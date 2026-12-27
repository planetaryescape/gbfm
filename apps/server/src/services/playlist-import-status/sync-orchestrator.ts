import type { D1Database } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Option, Result, Schema } from 'effect'

import { Database, makeDatabaseClient } from '@/db/layer'
import type { CommandCheckpoint } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'
import { MusicImportArtwork } from '@/mcp/music-import/artwork'
import { canonicalJson, digest } from '@/mcp/operations/persistence'
import type { JsonValue, OperationContext, OperationOutcome } from '@/mcp/operations/store'
import {
  makeGuardedSpotifyPlaylistSync,
  spotifyPlaylistSyncNormalizedInput,
} from '@/services/canonical-music-identity/guarded-spotify-playlist-sync'
import { makeGuardedSpotifyRefresh } from '@/services/canonical-music-identity/guarded-spotify-refresh'

import { readPlaylistAcceptedIntent } from './accepted-intent'
import { playlistImportCoupledSyncRefreshPlan } from './coupled-statements'
import type {
  PlaylistImportOrchestrationResult,
  PlaylistImportSnapshots,
} from './provider-orchestrator'
import { resolvePlaylistWorkerImportStatus } from './service'
import { resolvePlaylistWorkerAuthority } from './worker-authority'

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const uuid = Schema.String.check(Schema.isUUID(4))

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const identifier = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const refreshReceipt = Schema.Struct({
  entityType: Schema.Literal('playlist'),
  entityId: identifier,
  changed: Schema.Boolean,
  artwork: Schema.optionalKey(Schema.Literal('pending')),
})

const rootStatusRow = Schema.Struct({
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
  leaseActive: Schema.Literals([0, 1]),
  playlistId: Schema.NullOr(identifier),
  playlistRevision: Schema.NullOr(count),
})

const providerScopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
] as const

const staleRequestId = async (...parts: ReadonlyArray<string>) => {
  const hex = await digest(canonicalJson(parts))
  const h = hex.slice(0, 32)

  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const failureResult = (
  operationIdValue: string,
  error: { readonly code: McpToolError['code'] },
): PlaylistImportOrchestrationResult => ({
  status: Match.value(error.code).pipe(
    Match.when('access_denied', () => 'access_denied' as const),
    Match.when('invalid_input', () => 'invalid_input' as const),
    Match.when('conflict', () => 'conflict' as const),
    Match.when('not_found', () => 'unavailable' as const),
    Match.when('unavailable', () => 'unavailable' as const),
    Match.when('expired', () => 'unavailable' as const),
    Match.when('rate_limited', () => 'unavailable' as const),
    Match.when('precondition_required', () => 'unavailable' as const),
    Match.when('verify_email', () => 'unavailable' as const),
    Match.when('notifications_disabled', () => 'unavailable' as const),
    Match.when('invalid_time', () => 'unavailable' as const),
    Match.exhaustive,
  ),
  operationId: operationIdValue,
  providerCalls: 0,
})

export const resolvePlaylistSyncOrchestrator = (dependencies: {
  readonly database: D1Database
  readonly snapshots: PlaylistImportSnapshots
  readonly now: () => number
}) => {
  const db = makeDatabaseClient(dependencies.database)

  const refresh = makeGuardedSpotifyRefresh({
    database: dependencies.database,
    provider: dependencies.snapshots.metadata,
    now: dependencies.now,
  })

  const sync = makeGuardedSpotifyPlaylistSync({
    database: dependencies.database,
    refresh,
  })

  const rootUnavailable = () =>
    new McpToolError({ code: 'unavailable', message: 'Playlist sync status unavailable.' })

  const root = Effect.fn('playlist.syncRoot')(function* (operationIdValue: string) {
    const row = yield* Effect.tryPromise({
      try: () =>
        db.get(sql`SELECT operation_id AS operationId,phase,revision,attempt_id AS attemptId,
            generation,lease_until AS leaseUntil,
            CASE WHEN lease_until > CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
              THEN 1 ELSE 0 END AS leaseActive,
            playlist_id AS playlistId,playlist_revision AS playlistRevision
          FROM playlist_import_statuses WHERE operation_id=${operationIdValue}`),
      catch: rootUnavailable,
    })

    if (row === undefined) return Option.none<typeof rootStatusRow.Type>()

    const decoded = yield* Schema.decodeUnknownEffect(rootStatusRow)(row).pipe(
      Effect.mapError(rootUnavailable),
    )

    return Option.some(decoded)
  })

  return Effect.fn('playlist.syncOrchestrator')(function* (
    raw: Schema.Json,
  ): Effect.fn.Return<PlaylistImportOrchestrationResult> {
    const parsed = yield* Schema.decodeUnknownEffect(
      Schema.Struct({
        operationId,
        maxProviderCalls: Schema.optionalKey(
          Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
        ),
      }),
      { onExcessProperty: 'error' },
    )(raw).pipe(Effect.result)

    if (Result.isFailure(parsed))
      return { status: 'invalid_input', operationId: 'invalid', providerCalls: 0 }

    const operationIdValue = parsed.success.operationId

    const intent = yield* readPlaylistAcceptedIntent({ operationId: operationIdValue }).pipe(
      Effect.provideService(Database, db),
      Effect.result,
    )

    if (Result.isFailure(intent))
      return {
        status: intent.failure.code === 'invalid_input' ? 'invalid_input' : 'unavailable',
        operationId: operationIdValue,
        providerCalls: 0,
      }

    if (intent.success.mode !== 'sync')
      return { status: 'invalid_input', operationId: operationIdValue, providerCalls: 0 }

    const authority = yield* resolvePlaylistWorkerAuthority({
      operationId: operationIdValue,
    }).pipe(Effect.provideService(Database, db), Effect.result)

    if (Result.isFailure(authority))
      return { status: 'access_denied', operationId: operationIdValue, providerCalls: 0 }

    const live = yield* authority.success.checkpoint(providerScopes).pipe(Effect.result)

    if (Result.isFailure(live))
      return {
        status: live.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
        operationId: operationIdValue,
        providerCalls: 0,
      }

    const lifecycle = yield* resolvePlaylistWorkerImportStatus({
      operationId: operationIdValue,
    }).pipe(Effect.provideService(Database, db), Effect.result)

    if (Result.isFailure(lifecycle))
      return { status: 'unavailable', operationId: operationIdValue, providerCalls: 0 }

    const status = lifecycle.success
    const currentResult = yield* root(operationIdValue).pipe(Effect.result)

    if (Result.isFailure(currentResult))
      return failureResult(operationIdValue, currentResult.failure)

    if (Option.isNone(currentResult.success))
      return { status: 'unavailable', operationId: operationIdValue, providerCalls: 0 }

    const current = currentResult.success.value

    const nonImportingStatus = Match.value(current.phase).pipe(
      Match.when('importing', () => undefined),
      Match.when('failed', () => 'failed' as const),
      Match.when('interrupted', () => 'failed' as const),
      Match.when('retired', () => 'failed' as const),
      Match.when('enrichment_pending', () => 'conflict' as const),
      Match.when('enriching', () => 'conflict' as const),
      Match.when('completed', () => 'conflict' as const),
      Match.when('partial', () => 'conflict' as const),
      Match.exhaustive,
    )

    if (nonImportingStatus !== undefined)
      return {
        status: nonImportingStatus,
        operationId: operationIdValue,
        providerCalls: 0,
      }

    if (
      !current.attemptId ||
      current.leaseActive !== 1 ||
      current.playlistId !== intent.success.targetPlaylistId ||
      current.playlistRevision !== intent.success.targetRevision
    )
      return { status: 'conflict', operationId: operationIdValue, providerCalls: 0 }

    const worker = {
      attemptId: current.attemptId,
      generation: current.generation,
      phase: 'importing' as const,
    }

    const workerInput = () => ({
      operationId: operationIdValue,
      attemptId: worker.attemptId,
      generation: worker.generation,
      phase: worker.phase,
    })

    const failSync = Effect.fn('playlist.syncFail')(function* (
      failureCode:
        | 'provider_unavailable'
        | 'source_changed'
        | 'authority_denied'
        | 'target_changed'
        | 'status_unavailable'
        | 'interrupted',
      latest: typeof current,
    ): Effect.fn.Return<PlaylistImportOrchestrationResult> {
      const failed = yield* status
        .failImport({
          ...workerInput(),
          expectedRevision: latest.revision,
          failureCode,
        })
        .pipe(Effect.result)

      if (Result.isFailure(failed)) return failureResult(operationIdValue, failed.failure)

      return {
        status: 'failed' as const,
        operationId: operationIdValue,
        failureCode,
        providerCalls: 0,
      }
    })

    const playlistId = current.playlistId
    const playlistRevision = current.playlistRevision

    if (playlistId === null || playlistRevision === null)
      return yield* failSync('target_changed', current)

    const playlistRequestId = yield* Effect.promise(() =>
      staleRequestId(operationIdValue, intent.success.sourceKey, 'playlist-sync'),
    )

    const key = {
      actorId: authority.success.actorId,
      clientId: authority.success.clientId,
      resource: authority.success.resource,
      operation: 'playlist_spotify_playlist_sync',
      requestId: playlistRequestId,
    }

    const coupledNormalizedInput = {
      operation: 'playlist_spotify_playlist_sync',
      operationId: operationIdValue,
      playlistId,
      playlistRevision,
      sourceKey: intent.success.sourceKey,
    } satisfies JsonValue

    const coupledAuthorize = async (checkpoint: CommandCheckpoint, outcome?: OperationOutcome) => {
      try {
        const row = await db.get(sql`SELECT 1 FROM playlist_import_statuses s
          WHERE s.operation_id=${operationIdValue}
            AND s.actor_id=${checkpoint.actorId} AND s.client_id=${checkpoint.clientId}
            AND s.resource=${checkpoint.resource}
            AND s.phase='importing' AND s.playlist_id=${playlistId}
            AND s.playlist_revision=${playlistRevision}
            AND s.attempt_id=${worker.attemptId} AND s.generation=${worker.generation}
            AND s.lease_until>CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            AND (${checkpoint.liveGuard})`)

        if (!row) return false

        if (outcome === undefined) return true

        const access = Schema.decodeUnknownOption(
          Schema.Struct({ entityType: Schema.Literal('playlist'), entityId: identifier }),
        )(outcome.access)

        return Option.isSome(access) && access.value.entityId === playlistId
      } catch {
        throw new Error('Playlist sync authorization unavailable')
      }
    }

    const command = {
      key,
      checkpoint: authority.success.checkpoint,
      playlistId,
      expectedRevision: playlistRevision,
      overwriteFields: ['title', 'description'] as const,
      artworkDelivery: 'best_effort' as const,
      coupled: {
        normalizedInput: coupledNormalizedInput,
        authorize: coupledAuthorize,
        build: ({ ctx, fence }: { readonly ctx: OperationContext; readonly fence: SQL }) => {
          const plan = playlistImportCoupledSyncRefreshPlan({
            prepare: ctx.prepare,
            authority: authority.success,
            worker,
            child: { fence, attemptId: ctx.attemptId },
            status: {
              operationId: operationIdValue,
              expectedRevision: current.revision,
              playlistId,
              playlistRevision,
            },
          })

          return {
            statements: plan.statements,
            assertApplied: plan.assertApplied,
            result: { statusRevision: plan.statusRevision },
          }
        },
      },
    }

    const refreshed = yield* sync(command)

    if (refreshed.status !== 'refresh')
      return yield* Match.value(refreshed.status).pipe(
        Match.when('access_denied', () =>
          Effect.succeed({
            status: 'access_denied' as const,
            operationId: operationIdValue,
            providerCalls: 0,
          }),
        ),
        Match.when('source_link_missing', () => failSync('source_changed', current)),
        Match.when('unsupported_source', () => failSync('source_changed', current)),
        Match.when('unavailable', () =>
          Effect.succeed({
            status: 'unavailable' as const,
            operationId: operationIdValue,
            providerCalls: 0,
          }),
        ),
        Match.when('conflict', () =>
          Effect.gen(function* () {
            const latestResult = yield* root(operationIdValue).pipe(Effect.result)

            if (Result.isFailure(latestResult))
              return failureResult(operationIdValue, latestResult.failure)

            return yield* Option.isSome(latestResult.success)
              ? failSync('target_changed', latestResult.success.value)
              : Effect.succeed({
                  status: 'conflict' as const,
                  operationId: operationIdValue,
                  providerCalls: 0,
                })
          }),
        ),
        Match.exhaustive,
      )

    if (refreshed.result.status !== 'applied' && refreshed.result.status !== 'replayed')
      return yield* Match.value(refreshed.result.status).pipe(
        Match.when('access_denied', () =>
          Effect.succeed({
            status: 'access_denied' as const,
            operationId: operationIdValue,
            providerCalls: 0,
          }),
        ),
        Match.when('unavailable', () =>
          Effect.succeed({
            status: 'unavailable' as const,
            operationId: operationIdValue,
            providerCalls: 0,
          }),
        ),
        Match.when('conflict', () => failSync('target_changed', current)),
        Match.when('expired', () => failSync('source_changed', current)),
        Match.when('invalid_input', () => failSync('source_changed', current)),
        Match.when('not_found', () => failSync('source_changed', current)),
        Match.exhaustive,
      )

    const receipt = yield* Schema.decodeUnknownEffect(refreshReceipt)(
      refreshed.result.outcome.result,
    ).pipe(Effect.result)

    if (Result.isFailure(receipt) || receipt.success.entityId !== playlistId)
      return { status: 'unavailable', operationId: operationIdValue, providerCalls: 0 }

    const refreshRevision = yield* Schema.decodeUnknownEffect(Schema.Int)(
      refreshed.result.outcome.revision,
    ).pipe(Effect.result)

    if (Result.isFailure(refreshRevision))
      return { status: 'unavailable', operationId: operationIdValue, providerCalls: 0 }

    let finalPlaylistRevision = refreshRevision.success

    if (receipt.success.artwork === 'pending') {
      const artwork = yield* Effect.serviceOption(MusicImportArtwork)

      if (Option.isNone(artwork))
        return { status: 'unavailable', operationId: operationIdValue, providerCalls: 0 }

      const recovered = yield* artwork.value
        .run(
          {
            key,
            normalizedInput: spotifyPlaylistSyncNormalizedInput(command, intent.success.sourceKey),
            sourceKey: intent.success.sourceKey,
            checkpoint: () => authority.success.checkpoint(providerScopes),
          },
          true,
        )
        .pipe(Effect.result)

      if (Result.isFailure(recovered)) {
        if (recovered.failure.code === 'access_denied')
          return { status: 'access_denied', operationId: operationIdValue, providerCalls: 0 }

        return { status: 'unavailable', operationId: operationIdValue, providerCalls: 0 }
      }

      if (recovered.success.phase !== 'delivered') {
        const latestResult = yield* root(operationIdValue).pipe(Effect.result)

        if (Result.isFailure(latestResult))
          return failureResult(operationIdValue, latestResult.failure)

        return yield* Option.isSome(latestResult.success)
          ? failSync(
              recovered.success.failureCode === 'stale_revision'
                ? 'target_changed'
                : 'provider_unavailable',
              latestResult.success.value,
            )
          : Effect.succeed({
              status: 'conflict' as const,
              operationId: operationIdValue,
              providerCalls: 0,
            })
      }

      if (recovered.success.associatedRevision !== null)
        finalPlaylistRevision = recovered.success.associatedRevision
    }

    const playlistRow = yield* Effect.tryPromise({
      try: () => db.get(sql`SELECT revision FROM music_playlists WHERE id=${playlistId}`),
      catch: () => undefined,
    }).pipe(Effect.catch(() => Effect.succeed(undefined)))

    const playlistObserved =
      playlistRow === undefined
        ? Option.none<{ readonly revision: number }>()
        : Schema.decodeUnknownOption(Schema.Struct({ revision: Schema.Int }))(playlistRow)

    if (
      Option.isNone(playlistObserved) ||
      playlistObserved.value.revision !== finalPlaylistRevision
    )
      return yield* failSync('target_changed', current)

    const latestResult = yield* root(operationIdValue).pipe(Effect.result)

    if (Result.isFailure(latestResult)) return failureResult(operationIdValue, latestResult.failure)

    if (Option.isNone(latestResult.success))
      return { status: 'conflict', operationId: operationIdValue, providerCalls: 0 }

    const latest = latestResult.success.value

    if (
      latest.phase !== 'importing' ||
      latest.attemptId !== worker.attemptId ||
      latest.generation !== worker.generation ||
      latest.leaseActive !== 1
    )
      return { status: 'conflict', operationId: operationIdValue, providerCalls: 0 }

    const progressed = yield* status
      .recordImportProgress({
        ...workerInput(),
        expectedRevision: latest.revision,
        processed: 0,
        failed: 0,
        total: 0,
      })
      .pipe(Effect.result)

    if (Result.isFailure(progressed)) return failureResult(operationIdValue, progressed.failure)

    const queued = yield* status
      .enqueueEnrichment({
        ...workerInput(),
        expectedRevision: progressed.success.revision,
        playlistId,
        playlistRevision: finalPlaylistRevision,
      })
      .pipe(Effect.result)

    if (Result.isFailure(queued)) return failureResult(operationIdValue, queued.failure)

    return {
      status: 'completed',
      operationId: operationIdValue,
      phase: 'enrichment_pending',
      processed: 0,
      total: 0,
      cursorPosition: null,
      providerCalls: 1,
    }
  })
}
