import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Option, Result, Schema } from 'effect'

import { makeDatabaseClient } from '@/db/layer'
import { omitUndefined } from '@/lib/omit-undefined'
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

import type { CanonicalReadOnlySnapshotProvider, CanonicalWriteIntent } from './contract'
import { canonicalMusicWriteStatements } from './guarded-write-statements'
import { parseMusicSource } from './music-source'

type Target = Extract<
  CanonicalWriteIntent['target'],
  { entityType: 'album' | 'track' | 'playlist' }
>

export type GuardedSpotifyRefreshInput = {
  readonly key: OperationKey
  readonly checkpoint: ReturnType<typeof CommandAuthority.of>['checkpoint']
  readonly target: Target
  readonly sourceUrl: string
  readonly mode: 'refresh' | 'enrich'
  readonly artworkDelivery?: 'preserve' | 'best_effort'
  readonly coupled?: GuardedSpotifyCoupledItem
}

export type GuardedSpotifyCoupledItem = {
  readonly normalizedInput: JsonValue
  readonly authorize: (
    checkpoint: CommandCheckpoint,
    outcome?: OperationOutcome,
  ) => Promise<boolean>
  readonly build: (input: { readonly ctx: OperationContext; readonly fence: SQL }) => {
    readonly statements: ReadonlyArray<D1PreparedStatement>
    readonly assertApplied: SQL
    readonly result: JsonValue
  }
}

const rowSchema = Schema.Struct({
  title: Schema.String,
  coverImageUrl: Schema.NullOr(Schema.String),
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  revision: Schema.Number,
})

const snapshotSchema = Schema.Struct({
  entityType: Schema.Literals(['album', 'track', 'playlist']),
  sourceUrl: Schema.String.check(Schema.isMaxLength(2048)),
  title: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(5000))),
})

const tables = { track: 'music_tracks', album: 'music_albums', playlist: 'music_playlists' }

export const spotifyRefreshNormalizedInput = (
  command: Pick<GuardedSpotifyRefreshInput, 'target' | 'mode' | 'artworkDelivery' | 'coupled'>,
  sourceKey: string,
) =>
  omitUndefined({
    target: {
      entityType: command.target.entityType,
      entityId: command.target.entityId,
      expectedRevision: command.target.expectedRevision,
      overwriteFields: [...command.target.overwriteFields].sort(),
    },
    sourceKey,
    mode: command.mode,
    coupled: command.coupled ? { intent: command.coupled.normalizedInput } : null,
    artwork: command.artworkDelivery === 'best_effort' ? 'best_effort' : undefined,
  })

export const makeGuardedSpotifyRefresh = (input: {
  readonly database: D1Database
  readonly provider: CanonicalReadOnlySnapshotProvider
  readonly now: () => number
}) => {
  const db = makeDatabaseClient(input.database)
  const store = createMcpOperationStore(input.database)

  return Effect.fn('CanonicalSpotifyRefresh.execute')(function* (
    command: GuardedSpotifyRefreshInput,
  ): Effect.fn.Return<OperationResult> {
    const services = yield* Effect.context()

    const sourceResult = yield* parseMusicSource(command.sourceUrl, command.target.entityType).pipe(
      Effect.result,
    )

    if (Result.isFailure(sourceResult)) return { status: 'invalid_input' } as const
    const source = sourceResult.success

    if (source.platform !== 'spotify' || source.sourceEntityType !== command.target.entityType)
      return { status: 'invalid_input' } as const

    if (command.target.overwriteFields.includes('coverImageUrl'))
      return { status: 'invalid_input' } as const

    if (command.artworkDelivery === 'best_effort' && command.target.entityType !== 'playlist')
      return { status: 'invalid_input' } as const

    const normalizedInput = spotifyRefreshNormalizedInput(command, source.sourceKey)

    const checkpoint = () =>
      command.checkpoint(
        command.coupled || command.target.entityType === 'playlist'
          ? ['catalogue:write', 'catalogue:import', 'providers:read', 'playlists:write']
          : ['catalogue:write', 'providers:read'],
      )

    const table = sql.identifier(tables[command.target.entityType])

    const authorize = async (outcome?: OperationOutcome) => {
      const result = await Effect.runPromiseWith(services)(checkpoint().pipe(Effect.result))

      if (Result.isFailure(result)) {
        if (result.failure.code === 'access_denied') return false
        throw new Error('Authority unavailable')
      }

      if (
        !(
          result.success.actorId === command.key.actorId &&
          result.success.clientId === command.key.clientId &&
          result.success.resource === command.key.resource
        )
      )
        return false

      const targetAuthorized = Boolean(
        await db.get(sql`SELECT 1 FROM ${table}
          WHERE id=${command.target.entityId} AND (${result.success.liveGuard})
          AND EXISTS (SELECT 1 FROM music_source_identities
            WHERE source_key=${source.sourceKey} AND state='resolved'
            AND entity_type=${command.target.entityType} AND entity_id=${command.target.entityId})`),
      )

      if (!targetAuthorized) return false

      return command.coupled ? command.coupled.authorize(result.success, outcome) : true
    }

    const lookup = yield* Effect.tryPromise({
      try: () => store.lookup({ key: command.key, normalizedInput, now: input.now(), authorize }),
      catch: () => ({ status: 'unavailable' }) as const,
    }).pipe(Effect.catch((error) => Effect.succeed(error)))

    if (lookup.status !== 'miss') return lookup

    const check = yield* checkpoint().pipe(Effect.result)

    if (Result.isFailure(check))
      return {
        status: check.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
      } as const

    if (
      check.success.actorId !== command.key.actorId ||
      check.success.clientId !== command.key.clientId ||
      check.success.resource !== command.key.resource
    )
      return { status: 'access_denied' } as const

    const row = yield* Effect.tryPromise({
      try: () =>
        db.get(sql`SELECT title, coverImageUrl, revision
            ${command.target.entityType === 'playlist' ? sql`, description` : sql``}
            FROM ${table} WHERE id=${command.target.entityId}
            AND revision=${command.target.expectedRevision}
            AND (${check.success.liveGuard})
            AND EXISTS (SELECT 1 FROM music_source_identities
              WHERE source_key=${source.sourceKey} AND state='resolved'
              AND entity_type=${command.target.entityType} AND entity_id=${command.target.entityId})`),
      catch: () => ({ status: 'unavailable' }) as const,
    }).pipe(Effect.result)

    if (Result.isFailure(row)) return row.failure
    const decoded = Schema.decodeUnknownOption(rowSchema)(row.success)

    if (Option.isNone(decoded)) {
      const retry = yield* Effect.tryPromise({
        try: () => store.lookup({ key: command.key, normalizedInput, now: input.now(), authorize }),
        catch: () => ({ status: 'unavailable' }) as const,
      }).pipe(Effect.catch((error) => Effect.succeed(error)))

      return retry.status === 'miss' ? ({ status: 'conflict' } as const) : retry
    }

    const current = decoded.value

    const snapshot = yield* input.provider
      .prepareSnapshot({ target: command.target, source, mode: command.mode })
      .pipe(Effect.result)

    if (Result.isFailure(snapshot))
      return Match.value(snapshot.failure).pipe(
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
    const parsedSnapshot = Schema.decodeUnknownOption(snapshotSchema)(snapshot.success)

    if (Option.isNone(parsedSnapshot)) return { status: 'invalid_input' } as const

    if (
      parsedSnapshot.value.entityType !== command.target.entityType ||
      parsedSnapshot.value.sourceUrl !== source.canonicalUrl
    )
      return { status: 'invalid_input' } as const

    const desiredTitle = command.target.overwriteFields.includes('title')
      ? parsedSnapshot.value.title
      : current.title

    const write =
      command.target.entityType === 'playlist'
        ? {
            entityType: 'playlist' as const,
            entityId: command.target.entityId,
            expectedRevision: command.target.expectedRevision,
            current: {
              title: current.title,
              description: current.description ?? null,
              coverImageUrl: current.coverImageUrl,
            },
            desired: {
              title: desiredTitle,
              description: command.target.overwriteFields.includes('description')
                ? (parsedSnapshot.value.description ?? current.description ?? null)
                : (current.description ?? null),
              coverImageUrl: current.coverImageUrl,
            },
          }
        : {
            entityType: command.target.entityType,
            entityId: command.target.entityId,
            expectedRevision: command.target.expectedRevision,
            current: { title: current.title, coverImageUrl: current.coverImageUrl },
            desired: { title: desiredTitle, coverImageUrl: current.coverImageUrl },
          }

    const fresh = yield* checkpoint().pipe(Effect.result)

    if (Result.isFailure(fresh))
      return {
        status: fresh.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
      } as const

    if (
      fresh.success.actorId !== command.key.actorId ||
      fresh.success.clientId !== command.key.clientId ||
      fresh.success.resource !== command.key.resource
    )
      return { status: 'access_denied' } as const

    return yield* Effect.tryPromise({
      try: () =>
        store.execute({
          key: command.key,
          normalizedInput,
          now: input.now(),
          authorize,
          build: (ctx) => {
            const plan = canonicalMusicWriteStatements({
              write,
              sourceFence: {
                ownedSources: [],
                aliases: [source],
                ownerToken: '',
                reference: {
                  entityType: command.target.entityType,
                  entityId: command.target.entityId,
                },
              },
              ctx,
              liveGuard: fresh.success.liveGuard,
              now: input.now(),
            })

            const coupled = command.coupled?.build({ ctx, fence: plan.dependentFence })
            const statements = [...plan.statements]

            if (coupled || command.artworkDelivery === 'best_effort')
              statements.push(ctx.assert(plan.assertApplied))

            if (command.artworkDelivery === 'best_effort')
              statements.push(
                createArtworkStageStatement(ctx, {
                  disposition: 'reused',
                  entityType: command.target.entityType,
                  entityId: command.target.entityId,
                  catalogueRevision: plan.revision,
                  sourceIdentityKey: source.sourceKey,
                  artworkPolicy: 'best_effort',
                }),
              )

            if (coupled) statements.push(...coupled.statements)

            const stage =
              command.artworkDelivery === 'best_effort'
                ? sql`EXISTS (SELECT 1 FROM mcp_operation_artwork WHERE operation_id=${ctx.operationId}
                AND entity_type=${command.target.entityType} AND entity_id=${command.target.entityId}
                AND catalogue_revision=${plan.revision} AND source_identity_key=${source.sourceKey}
                AND artwork_policy='best_effort' AND phase='pending')`
                : sql`1`

            const assertApplied = coupled
              ? sql`(${plan.assertApplied}) AND (${stage}) AND (${coupled.assertApplied})`
              : sql`(${plan.assertApplied}) AND (${stage})`

            return {
              statements,
              assertApplied,
              outcome: {
                result: omitUndefined({
                  entityType: command.target.entityType,
                  entityId: command.target.entityId,
                  changed: plan.changed,
                  coupled: coupled?.result ?? null,
                  artwork: command.artworkDelivery === 'best_effort' ? 'pending' : undefined,
                }),
                revision: plan.revision,
                access: {
                  entityType: command.target.entityType,
                  entityId: command.target.entityId,
                },
              },
            }
          },
        }),
      catch: () => ({ status: 'unavailable' }) as const,
    }).pipe(Effect.catch((error) => Effect.succeed(error)))
  })
}
