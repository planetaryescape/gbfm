import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'

import { Database, makeDatabaseClient } from '@/db/layer'
import type { CommandCheckpoint } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'
import {
  createMcpOperationStore,
  type JsonValue,
  type OperationOutcome,
  type OperationResult,
} from '@/mcp/operations/store'
import type { CanonicalReadOnlySnapshotProvider } from '@/services/canonical-music-identity/contract'
import { makeGuardedSpotifyRefresh } from '@/services/canonical-music-identity/guarded-spotify-refresh'

import { readPlaylistAcceptedIntent } from './accepted-intent'
import {
  playlistImportCoupledMembershipPlan,
  playlistImportCoupledProgressPlan,
} from './coupled-statements'
import {
  PlaylistItemIntentItem,
  playlistImportItemIntentOutcomeAssertion,
  playlistImportItemIntentOutcomeStatement,
  playlistImportItemIntentPendingAssertion,
} from './item-intents'
import { resolvePlaylistWorkerAuthority } from './worker-authority'

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const uuid = Schema.String.check(Schema.isUUID(4))

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const playlistId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const itemIndex = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 499 }))

const itemRow = Schema.Struct({
  ...PlaylistItemIntentItem.fields,
  mode: Schema.Literals(['refresh', 'enrich']),
  overwriteFields: Schema.fromJsonString(PlaylistItemIntentItem.fields.overwriteFields),
  state: Schema.Literals(['pending', 'completed', 'failed']),
  childAttemptId: Schema.NullOr(uuid),
})

const statusRow = Schema.Struct({
  operationId,
  phase: Schema.Literals([
    'importing',
    'enrichment_pending',
    'enriching',
    'completed',
    'partial',
    'failed',
    'interrupted',
    'retired',
  ]),
  revision: count,
  attemptId: Schema.NullOr(uuid),
  generation: count,
  leaseUntil: Schema.NullOr(count),
  playlistId,
  playlistRevision: count,
  enrichmentProcessed: count,
  enrichmentFailed: count,
  enrichmentTotal: Schema.NullOr(count),
  cursorPosition: Schema.NullOr(count),
  cursorTrackId: Schema.NullOr(uuid),
})

const request = Schema.Struct({ operationId, itemIndex })

const providerScopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
] as const

const adapterOperation = 'playlist_spotify_track_item'

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist item executor unavailable.' })

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid playlist item request.' })

const conflict = () =>
  new McpToolError({ code: 'conflict', message: 'Playlist item is not executable.' })

const spotifyTrackUrl = (sourceKey: string) => {
  const match = /^spotify:track:([A-Za-z0-9]{1,256})$/.exec(sourceKey)

  return match ? `https://open.spotify.com/track/${match[1]}` : undefined
}

export const makePlaylistSpotifyTrackItemExecutor = (input: {
  readonly database: D1Database
  readonly provider: CanonicalReadOnlySnapshotProvider
  readonly now: () => number
}) => {
  const database = makeDatabaseClient(input.database)
  const store = createMcpOperationStore(input.database)

  const refresh = makeGuardedSpotifyRefresh({
    database: input.database,
    provider: input.provider,
    now: input.now,
  })

  return Effect.fn('playlist.executeSpotifyTrackItem')(function* (
    raw: Schema.Json,
  ): Effect.fn.Return<OperationResult, McpToolError> {
    const services = yield* Effect.context()

    const parsed = yield* Schema.decodeUnknownEffect(request, { onExcessProperty: 'error' })(
      raw,
    ).pipe(Effect.mapError(invalid))

    const statusFetched = yield* Effect.tryPromise({
      try: () =>
        database.get(sql`SELECT operation_id AS operationId,phase,revision,
            attempt_id AS attemptId,generation,lease_until AS leaseUntil,
            playlist_id AS playlistId,playlist_revision AS playlistRevision,
            enrichment_processed AS enrichmentProcessed,enrichment_failed AS enrichmentFailed,
            enrichment_total AS enrichmentTotal,cursor_position AS cursorPosition,
            cursor_track_id AS cursorTrackId
          FROM playlist_import_statuses WHERE operation_id=${parsed.operationId}`),
      catch: unavailable,
    })

    if (!statusFetched) return yield* conflict()

    const status = yield* Schema.decodeUnknownEffect(statusRow)(statusFetched).pipe(
      Effect.mapError(() => conflict()),
    )

    const itemFetched = yield* Effect.tryPromise({
      try: () =>
        database.get(sql`SELECT item_index AS itemIndex,intent_hash AS intentHash,
            child_request_id AS childRequestId,source_key AS sourceKey,mode,
            target_entity_id AS targetEntityId,target_revision AS targetRevision,
            overwrite_fields AS overwriteFields,state,child_attempt_id AS childAttemptId
          FROM playlist_import_item_intents
          WHERE operation_id=${parsed.operationId} AND item_index=${parsed.itemIndex}`),
      catch: unavailable,
    })

    if (!itemFetched) return yield* conflict()

    const item = yield* Schema.decodeUnknownEffect(itemRow)(itemFetched).pipe(
      Effect.mapError(() => conflict()),
    )

    const acceptedIntent = yield* readPlaylistAcceptedIntent({
      operationId: parsed.operationId,
    }).pipe(
      Effect.provideService(Database, database),
      Effect.mapError((error) =>
        error.code === 'access_denied' || error.code === 'invalid_input' ? error : conflict(),
      ),
    )

    if (item.itemIndex >= acceptedIntent.itemLimit) return yield* conflict()

    const targetEntityId = item.targetEntityId
    const targetRevision = item.targetRevision

    if (targetEntityId === null || targetRevision === null) return yield* conflict()

    const trackUrl = spotifyTrackUrl(item.sourceKey)

    if (!trackUrl) return yield* invalid()

    const authority = yield* resolvePlaylistWorkerAuthority({
      operationId: parsed.operationId,
    }).pipe(Effect.provideService(Database, database))

    yield* authority.checkpoint(providerScopes)

    const activeStatus =
      item.state === 'pending'
        ? status.phase === 'enriching' &&
          status.attemptId !== null &&
          status.playlistId !== null &&
          status.enrichmentTotal !== null &&
          status.enrichmentProcessed < status.enrichmentTotal &&
          status.revision < Number.MAX_SAFE_INTEGER &&
          status.playlistRevision < Number.MAX_SAFE_INTEGER
          ? status
          : undefined
        : undefined

    if (item.state === 'pending' && !activeStatus) return yield* conflict()

    const worker = activeStatus?.attemptId
      ? {
          attemptId: activeStatus.attemptId,
          generation: activeStatus.generation,
          phase: 'enriching' as const,
        }
      : undefined

    const normalizedItem = {
      operationId: parsed.operationId,
      itemIndex: item.itemIndex,
      intentHash: item.intentHash,
      childRequestId: item.childRequestId,
      sourceKey: item.sourceKey,
      mode: item.mode,
      targetEntityId,
      targetRevision,
      overwriteFields: [...item.overwriteFields].sort(),
    } satisfies JsonValue

    const normalizedInput = {
      target: {
        entityType: 'track',
        entityId: targetEntityId,
        expectedRevision: targetRevision,
        overwriteFields: [...item.overwriteFields].sort(),
      },
      sourceKey: item.sourceKey,
      mode: item.mode,
      coupled: { intent: normalizedItem },
    } satisfies JsonValue

    const key = {
      actorId: authority.actorId,
      clientId: authority.clientId,
      resource: authority.resource,
      operation: adapterOperation,
      requestId: item.childRequestId,
    }

    const coupledAuthorize = async (current: CommandCheckpoint, outcome?: OperationOutcome) => {
      try {
        const itemGuard = outcome
          ? sql`i.state='completed' AND i.child_attempt_id IS NOT NULL`
          : sql`i.state IN ('pending','completed')`

        const row = await database.get(sql`SELECT 1 FROM playlist_import_statuses s
          JOIN playlist_import_item_intents i
            ON i.operation_id=s.operation_id AND i.item_index=${item.itemIndex}
          WHERE s.operation_id=${parsed.operationId}
            AND s.actor_id=${current.actorId}
            AND s.client_id=${current.clientId}
            AND s.resource=${current.resource}
            AND s.phase IN ('enriching','completed','partial')
            AND (${current.liveGuard})
            AND i.intent_hash=${item.intentHash}
            AND i.child_request_id=${item.childRequestId}
            AND i.source_key=${item.sourceKey}
            AND i.mode=${item.mode}
            AND i.target_entity_id=${targetEntityId}
            AND i.target_revision=${targetRevision}
            AND i.overwrite_fields=${JSON.stringify(item.overwriteFields)}
            AND ${itemGuard}`)

        return Boolean(row)
      } catch {
        throw new Error('Playlist item authorization unavailable')
      }
    }

    const authorizeLookupEffect = Effect.fn('playlist.trackItemAuthorizeLookup')(function* (
      outcome?: OperationOutcome,
    ) {
      const current = yield* authority.checkpoint(providerScopes).pipe(Effect.result)

      if (Result.isFailure(current)) {
        if (current.failure.code === 'access_denied') return false

        return yield* unavailable()
      }

      if (
        current.success.actorId !== authority.actorId ||
        current.success.clientId !== authority.clientId ||
        current.success.resource !== authority.resource
      )
        return false

      const allowed = yield* Effect.tryPromise({
        try: () => coupledAuthorize(current.success, outcome),
        catch: unavailable,
      }).pipe(Effect.result)

      if (Result.isFailure(allowed)) return yield* allowed.failure

      return allowed.success
    })

    const authorizeLookup = (outcome?: OperationOutcome) =>
      Effect.runPromiseWith(services)(authorizeLookupEffect(outcome))

    const lookedUp = yield* Effect.tryPromise({
      try: () =>
        store.lookup({
          key,
          normalizedInput,
          now: input.now(),
          authorize: authorizeLookup,
        }),
      catch: unavailable,
    })

    if (lookedUp.status !== 'miss') return lookedUp

    if (item.state !== 'pending' || !activeStatus || !worker || !activeStatus.playlistId)
      return yield* conflict()

    const command = {
      key,
      checkpoint: authority.checkpoint,
      target: {
        entityType: 'track' as const,
        entityId: targetEntityId,
        expectedRevision: targetRevision,
        overwriteFields: item.overwriteFields,
      },
      sourceUrl: trackUrl,
      mode: item.mode,
      coupled: {
        normalizedInput: normalizedItem,
        authorize: coupledAuthorize,
        build: ({
          ctx,
          fence,
        }: Parameters<NonNullable<Parameters<typeof refresh>[0]['coupled']>['build']>[0]) => {
          if (
            !worker ||
            !activeStatus ||
            !activeStatus.playlistId ||
            activeStatus.enrichmentTotal === null
          ) {
            throw new Error('Playlist item is not executable')
          }

          const child = { fence, attemptId: ctx.attemptId }

          const pendingAssertion = playlistImportItemIntentPendingAssertion({
            authority,
            worker,
            item,
            child,
          })

          const membership = playlistImportCoupledMembershipPlan({
            prepare: ctx.prepare,
            authority,
            worker,
            child,
            membership: {
              playlistId: activeStatus.playlistId,
              expectedPlaylistRevision: activeStatus.playlistRevision,
              trackId: targetEntityId,
              position: item.itemIndex,
            },
          })

          const progress = playlistImportCoupledProgressPlan({
            prepare: ctx.prepare,
            authority,
            worker,
            child,
            status: {
              operationId: activeStatus.operationId,
              expectedRevision: activeStatus.revision,
              playlistId: activeStatus.playlistId,
              playlistRevision: activeStatus.playlistRevision,
              enrichmentProcessed: activeStatus.enrichmentProcessed,
              enrichmentFailed: activeStatus.enrichmentFailed,
              enrichmentTotal: activeStatus.enrichmentTotal,
              cursorPosition: activeStatus.cursorPosition,
              cursorTrackId: activeStatus.cursorTrackId,
            },
            progress: {
              processed: activeStatus.enrichmentProcessed + 1,
              failed: activeStatus.enrichmentFailed,
              total: activeStatus.enrichmentTotal,
              cursorPosition: item.itemIndex,
              cursorTrackId: targetEntityId,
              playlistRevision: membership.nextPlaylistRevision,
            },
          })

          const outcome = { state: 'completed' as const, entityId: targetEntityId }

          const outcomeStatement = playlistImportItemIntentOutcomeStatement({
            prepare: ctx.prepare,
            authority,
            worker,
            item,
            outcome,
            child,
          })

          const outcomeAssertion = playlistImportItemIntentOutcomeAssertion({
            authority,
            worker,
            item,
            outcome,
            child,
          })

          return {
            statements: [
              ctx.assert(pendingAssertion),
              membership.statements[0],
              membership.statements[1],
              progress.statements[0],
              outcomeStatement,
            ],
            assertApplied: sql`(${membership.assertApplied})
              AND (${progress.assertApplied})
              AND (${outcomeAssertion})`,
            result: {
              itemIndex: item.itemIndex,
              entityId: targetEntityId,
              processed: activeStatus.enrichmentProcessed + 1,
              cursorPosition: item.itemIndex,
              playlistRevision: membership.nextPlaylistRevision,
            },
          }
        },
      },
    }

    return yield* refresh(command)
  })
}
