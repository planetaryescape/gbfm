import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Clock, Effect, Match, Option, Result, Schema } from 'effect'

import { makeDatabaseClient } from '@/db/layer'
import type { CommandAuthority, CommandCheckpoint } from '@/mcp/command-authority'
import { createArtworkStageStatement } from '@/mcp/operations/staged-store'
import {
  createMcpOperationStore,
  type JsonValue,
  type OperationContext,
  type OperationKey,
  type OperationOutcome,
  type OperationResult,
} from '@/mcp/operations/store'

import type { ArtworkDelivery, CanonicalMusicIdentityService } from './contract'
import { MusicIdentityAuthorizationFailed, MusicIdentityStorageError } from './errors'
import { CanonicalImportPersistence } from './import-persistence'
import { parseMusicSource } from './music-source'
import type { CanonicalCommit, EntityReference } from './repository'
import type { SpotifySourceSnapshotProvider } from './spotify-snapshot'

const tables = { track: 'music_tracks', playlist: 'music_playlists' }

const receipt = Schema.Struct({
  entityType: Schema.Literals(['track', 'playlist']),
  entityId: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  sourceKey: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  created: Schema.Boolean,
})

const request = Schema.Struct({
  sourceKey: Schema.String.check(Schema.isPattern(/^spotify:(track|playlist):[A-Za-z0-9]{1,256}$/)),
  entityType: Schema.Literals(['track', 'playlist']),
  artworkDelivery: Schema.Literals(['preserve', 'required', 'best_effort']),
})

export type GuardedSpotifyImportInput = {
  readonly key: OperationKey
  readonly checkpoint: ReturnType<typeof CommandAuthority.of>['checkpoint']
  readonly sourceKey: string
  readonly entityType: 'track' | 'playlist'
  readonly artworkDelivery: ArtworkDelivery
  readonly coupled?: {
    readonly normalizedInput: JsonValue
    readonly authorize: (
      checkpoint: CommandCheckpoint,
      outcome?: OperationOutcome,
    ) => Promise<boolean>
    readonly build: (input: {
      readonly ctx: OperationContext
      readonly fence: SQL
      readonly entityId: string
    }) => {
      readonly statements: ReadonlyArray<D1PreparedStatement>
      readonly assertApplied: SQL
      readonly result: JsonValue
    }
  }
}

export const spotifyImportNormalizedInput = (input: GuardedSpotifyImportInput) => ({
  sourceKey: input.sourceKey,
  entityType: input.entityType,
  artwork: input.artworkDelivery,
  coupled: input.coupled ? { intent: input.coupled.normalizedInput } : null,
})

export const makeGuardedSpotifyImport = (dependencies: {
  readonly database: D1Database
  readonly identity: CanonicalMusicIdentityService
  readonly snapshots: SpotifySourceSnapshotProvider
}) => {
  const db = makeDatabaseClient(dependencies.database)
  const operations = createMcpOperationStore(dependencies.database)

  return Effect.fn('GuardedSpotifyImport.execute')(function* (
    input: GuardedSpotifyImportInput,
  ): Effect.fn.Return<OperationResult> {
    const parsed = Schema.decodeUnknownOption(request)(input)

    if (Option.isNone(parsed)) return { status: 'invalid_input' } as const
    const { sourceKey, entityType, artworkDelivery } = parsed.value
    const prefix = `spotify:${entityType}:`

    if (!sourceKey.startsWith(prefix)) return { status: 'invalid_input' } as const

    const sourceResult = yield* parseMusicSource(
      `https://open.spotify.com/${entityType}/${sourceKey.slice(prefix.length)}`,
      entityType,
    ).pipe(Effect.result)

    if (Result.isFailure(sourceResult)) return { status: 'invalid_input' } as const
    const source = sourceResult.success

    if (
      source.platform !== 'spotify' ||
      source.sourceEntityType !== entityType ||
      source.sourceKey !== sourceKey
    )
      return { status: 'invalid_input' } as const

    const services = yield* Effect.context()

    const normalizedInput = spotifyImportNormalizedInput(input)

    const checkpoint = () =>
      input.checkpoint(
        input.coupled || entityType === 'playlist'
          ? ['catalogue:write', 'catalogue:import', 'providers:read', 'playlists:write']
          : ['catalogue:write', 'catalogue:import', 'providers:read'],
      )

    const authorize = async (outcome?: OperationOutcome) => {
      const checked = await Effect.runPromiseWith(services)(checkpoint().pipe(Effect.result))

      if (Result.isFailure(checked)) {
        if (checked.failure.code === 'access_denied') return false
        throw new Error('Import authority unavailable')
      }

      if (
        checked.success.actorId !== input.key.actorId ||
        checked.success.clientId !== input.key.clientId ||
        checked.success.resource !== input.key.resource
      )
        return false

      if (input.coupled && !(await input.coupled.authorize(checked.success, outcome))) return false

      if (!outcome) return true
      const saved = Schema.decodeUnknownOption(receipt)(outcome.result)

      if (
        Option.isNone(saved) ||
        saved.value.sourceKey !== source.sourceKey ||
        saved.value.entityType !== input.entityType
      )
        return false

      return Boolean(
        await db.get(sql`SELECT 1 FROM ${sql.identifier(tables[saved.value.entityType])}
        WHERE id=${saved.value.entityId} AND (${checked.success.liveGuard})
        AND EXISTS (SELECT 1 FROM music_source_identities WHERE source_key=${source.sourceKey}
          AND state='resolved' AND entity_type=${saved.value.entityType} AND entity_id=${saved.value.entityId})`),
      )
    }

    const lookup = () =>
      Effect.tryPromise({
        try: async () =>
          operations.lookup({
            key: input.key,
            normalizedInput,
            now: await Effect.runPromiseWith(services)(Clock.currentTimeMillis),
            authorize,
          }),
        catch: () => ({ status: 'unavailable' }) as const,
      }).pipe(Effect.catch((error) => Effect.succeed(error)))

    const initial = yield* lookup()

    if (initial.status !== 'miss') return initial

    let applied = false
    let persistenceResult: OperationResult | undefined

    const persist = Effect.fn('GuardedSpotifyImport.persist')(function* (
      reference: EntityReference,
      commit?: {
        readonly input: CanonicalCommit
        readonly build: (guard: SQL) => ReadonlyArray<D1PreparedStatement>
      },
    ) {
      if (reference.entityType !== input.entityType) return { status: 'conflict' } as const
      const checked = yield* checkpoint().pipe(Effect.result)

      if (Result.isFailure(checked))
        return {
          status: checked.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
        } as const

      if (
        checked.success.actorId !== input.key.actorId ||
        checked.success.clientId !== input.key.clientId ||
        checked.success.resource !== input.key.resource
      )
        return { status: 'access_denied' } as const
      const table = sql.identifier(tables[input.entityType])

      const row = commit?.input.entity
        ? undefined
        : yield* Effect.tryPromise({
            try: () => db.get(sql`SELECT revision FROM ${table} WHERE id=${reference.entityId}`),
            catch: () => undefined,
          }).pipe(Effect.result)

      if (row && Result.isFailure(row)) return { status: 'unavailable' } as const

      const decoded =
        row && Result.isSuccess(row)
          ? Schema.decodeUnknownOption(Schema.Struct({ revision: Schema.Int }))(row.success)
          : Option.some({ revision: 0 })

      if (Option.isNone(decoded)) return { status: 'conflict' } as const
      const revision = decoded.value.revision + (commit && !commit.input.entity ? 1 : 0)

      if (!Number.isSafeInteger(revision) || revision >= Number.MAX_SAFE_INTEGER)
        return { status: 'conflict' } as const
      const now = yield* Clock.currentTimeMillis

      const result = yield* Effect.tryPromise({
        try: () =>
          operations.execute({
            key: input.key,
            normalizedInput,
            now,
            authorize,
            build: (ctx) => {
              const live = sql`(${ctx.fence}) AND (${checked.success.liveGuard})`

              const owned = commit
                ? sql`(SELECT COUNT(*) FROM music_source_identities WHERE source_key IN (${sql.join(
                    commit.input.ownedSources.map((owned) => sql`${owned.sourceKey}`),
                    sql`, `,
                  )})
                  AND state='resolving' AND owner_token=${commit.input.ownerToken}
                  AND lease_expires_at>CAST((julianday('now')-2440587.5)*86400000 AS INTEGER))=${commit.input.ownedSources.length}`
                : sql`1`

              const exact = sql`EXISTS (SELECT 1 FROM music_source_identities WHERE source_key=${source.sourceKey} AND state='resolved'
              AND entity_type=${reference.entityType} AND entity_id=${reference.entityId})`

              const statements = commit
                ? [ctx.assert(sql`(${live}) AND (${owned})`), ...commit.build(live)]
                : []

              if (commit)
                statements.push(
                  ctx.prepare(sql`UPDATE ${table} SET revision=${revision},last_operation_id=${ctx.attemptId}
              WHERE id=${reference.entityId} AND revision=${decoded.value.revision} AND (${live}) AND (${exact})`),
                )

              const target = commit
                ? sql`EXISTS (SELECT 1 FROM ${table} WHERE id=${reference.entityId} AND revision=${revision} AND last_operation_id=${ctx.attemptId})`
                : sql`EXISTS (SELECT 1 FROM ${table} WHERE id=${reference.entityId} AND revision=${revision})`

              const applied = sql`(${live}) AND (${target}) AND (${exact})`
              statements.push(ctx.assert(applied))

              if (artworkDelivery !== 'preserve')
                statements.push(
                  createArtworkStageStatement(ctx, {
                    disposition: commit?.input.entity ? 'created' : 'reused',
                    entityType: reference.entityType,
                    entityId: reference.entityId,
                    catalogueRevision: revision,
                    sourceIdentityKey: source.sourceKey,
                    artworkPolicy: artworkDelivery,
                  }),
                )

              const coupled = input.coupled?.build({
                ctx,
                fence: applied,
                entityId: reference.entityId,
              })

              if (coupled) statements.push(...coupled.statements)

              const stage =
                artworkDelivery === 'preserve'
                  ? sql`1`
                  : sql`EXISTS (SELECT 1 FROM mcp_operation_artwork WHERE operation_id=${ctx.operationId}
                  AND entity_type=${reference.entityType} AND entity_id=${reference.entityId}
                  AND catalogue_revision=${revision} AND source_identity_key=${source.sourceKey}
                  AND artwork_policy=${artworkDelivery} AND phase='pending')`

              const final = coupled
                ? sql`(${applied}) AND (${stage}) AND (${coupled.assertApplied})`
                : sql`(${applied}) AND (${stage})`

              return {
                statements,
                assertApplied: final,
                outcome: {
                  result: {
                    entityType: reference.entityType,
                    entityId: reference.entityId,
                    sourceKey: source.sourceKey,
                    created: Boolean(commit?.input.entity),
                    artwork: artworkDelivery === 'preserve' ? 'preserved' : 'pending',
                    coupled: coupled?.result ?? null,
                  },
                  revision,
                  access: { entityType: reference.entityType, entityId: reference.entityId },
                },
              }
            },
          }),
        catch: () => ({ status: 'unavailable' }) as const,
      }).pipe(Effect.catch((error) => Effect.succeed(error)))

      if (result.status === 'applied') applied = true
      persistenceResult = result

      return result
    })

    const resolved = yield* dependencies.identity
      .resolvePreparedSource({
        source,
        entityType: input.entityType,
        loadSnapshot: dependencies.snapshots.readSource({ source, entityType: input.entityType }),
        authorize: Effect.fn('GuardedSpotifyImport.authorizeSource')(function* () {
          const current = yield* checkpoint().pipe(
            Effect.mapError(
              (error) =>
                new MusicIdentityAuthorizationFailed({
                  reason: error.code === 'access_denied' ? 'denied' : 'unavailable',
                }),
            ),
          )

          if (
            current.actorId !== input.key.actorId ||
            current.clientId !== input.key.clientId ||
            current.resource !== input.key.resource
          )
            return yield* new MusicIdentityAuthorizationFailed({ reason: 'denied' })

          const coupled = input.coupled

          if (!coupled) return yield* Effect.void

          const allowed = yield* Effect.tryPromise({
            try: () => coupled.authorize(current),
            catch: () => new MusicIdentityAuthorizationFailed({ reason: 'unavailable' }),
          })

          if (!allowed) return yield* new MusicIdentityAuthorizationFailed({ reason: 'denied' })

          return yield* Effect.void
        }),
      })
      .pipe(
        Effect.provideService(CanonicalImportPersistence, {
          commit: (commit, build) =>
            persist(commit.reference, { input: commit, build }).pipe(
              Effect.flatMap((result) =>
                result.status === 'applied' || result.status === 'replayed'
                  ? Effect.succeed(true)
                  : Effect.fail(
                      new MusicIdentityStorageError({
                        operation: 'import.commit',
                        message: 'Import receipt unavailable.',
                      }),
                    ),
              ),
            ),
        }),
        Effect.result,
      )

    if (Result.isSuccess(resolved)) {
      const existing = yield* lookup()

      if (existing.status === 'miss')
        yield* persist({
          entityType: resolved.success.entityType,
          entityId: resolved.success.entity.id,
        })
    }

    const after = yield* lookup()

    if (after.status === 'replayed' && applied) return { ...after, status: 'applied' } as const

    if (after.status !== 'miss') return after

    if (
      persistenceResult &&
      persistenceResult.status !== 'applied' &&
      persistenceResult.status !== 'replayed'
    )
      return persistenceResult

    if (Result.isFailure(resolved))
      return Match.value(resolved.failure).pipe(
        Match.tags({
          MusicSourceInvalid: () => ({ status: 'invalid_input' }) as const,
          MusicIdentityInvalidSnapshot: () => ({ status: 'invalid_input' }) as const,
          MusicIdentityProviderRejected: (error) =>
            error.reason === 'not_found'
              ? ({ status: 'not_found' } as const)
              : ({ status: 'invalid_input' } as const),
          MusicIdentityAuthorizationFailed: (error) =>
            error.reason === 'denied'
              ? ({ status: 'access_denied' } as const)
              : ({ status: 'unavailable' } as const),
          MusicIdentityBusy: () => ({ status: 'unavailable' }) as const,
          MusicIdentityAliasCollision: () => ({ status: 'conflict' }) as const,
          MusicIdentityConflict: () => ({ status: 'conflict' }) as const,
          MusicIdentityEntityNotFound: () => ({ status: 'not_found' }) as const,
          MusicIdentitySourceLinkNotFound: () => ({ status: 'not_found' }) as const,
          MusicIdentityArtworkDeliveryFailed: () => ({ status: 'unavailable' }) as const,
          MusicIdentityProviderUnavailable: () => ({ status: 'unavailable' }) as const,
          MusicIdentityStorageError: () => ({ status: 'unavailable' }) as const,
        }),
        Match.exhaustive,
      )

    return { status: 'unavailable' } as const
  })
}
