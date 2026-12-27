import { sql } from 'drizzle-orm'
import { Effect, Match, Option, Schema } from 'effect'

import { Database } from '@/db/layer'
import { McpToolError } from '@/mcp/contracts'
import { CanonicalMusicIdentity } from '@/services/canonical-music-identity'
import { BoundedSpotifySnapshots } from '@/services/canonical-music-identity/spotify-bounded-transport'

import { readPlaylistAcceptedIntent } from './accepted-intent'
import { resolvePlaylistEnrichmentOrchestrator } from './enrichment-orchestrator'
import { PlaylistStatusWorkerNotEnabled } from './outbox'
import {
  type PlaylistImportOrchestrationResult,
  resolvePlaylistImportOrchestrator,
} from './provider-orchestrator'
import { resolvePlaylistSyncOrchestrator } from './sync-orchestrator'
import { PlaylistTrackEnrichmentService } from './track-enrichment-adapter'
import { selectPlaylistStatusDelivery } from './worker-selection'

export { PlaylistStatusWorkerNotEnabled }

export class PlaylistStatusWorkerPending extends Schema.TaggedError<
  PlaylistStatusWorkerPending,
  { readonly brand: unique symbol }
>()('PlaylistStatusWorkerPending', {}) {}

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const jobRequest = Schema.Struct({
  operationId,
  dispatchAttempts: Schema.optionalKey(Schema.NullOr(count)),
  maxProviderCalls: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
  ),
})

const statusRow = Schema.Struct({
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
  dispatchAttempts: count,
})

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid playlist status worker job.' })

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist status worker unavailable.' })

const conflict = () =>
  new McpToolError({ code: 'conflict', message: 'Playlist status worker stale.' })

export const processPlaylistStatusWorkerJob = Effect.fn('playlist.statusWorkerJob')(function* (
  raw: Schema.Json,
) {
  const parsed = yield* Schema.decodeUnknownEffect(jobRequest, { onExcessProperty: 'error' })(
    raw,
  ).pipe(Effect.mapError(invalid))

  const db = yield* Database
  const identity = yield* CanonicalMusicIdentity
  const snapshots = yield* BoundedSpotifySnapshots

  const intent = yield* readPlaylistAcceptedIntent({ operationId: parsed.operationId })

  const status = yield* Effect.tryPromise({
    try: () =>
      db.get(sql`SELECT phase,revision,dispatch_attempts AS dispatchAttempts
        FROM playlist_import_statuses WHERE operation_id=${parsed.operationId}`),
    catch: unavailable,
  }).pipe(
    Effect.flatMap((row) =>
      row === undefined
        ? Effect.fail(conflict())
        : Schema.decodeUnknownEffect(statusRow)(row).pipe(Effect.mapError(() => conflict())),
    ),
  )

  const dispatchAttempts = parsed.dispatchAttempts ?? null

  if (dispatchAttempts !== null && status.dispatchAttempts !== dispatchAttempts)
    return yield* conflict()

  const decision = selectPlaylistStatusDelivery({
    mode: intent.mode,
    phase: status.phase,
    dispatchAttempts,
  })

  const now = Date.now

  const finish = (result: PlaylistImportOrchestrationResult) =>
    Match.value(result.status).pipe(
      Match.when('completed', () => Effect.succeed(result)),
      Match.when('failed', () => Effect.succeed(result)),
      Match.when('in_progress', () => Effect.fail(new PlaylistStatusWorkerPending())),
      Match.when('unavailable', () => Effect.fail(new PlaylistStatusWorkerPending())),
      Match.when('access_denied', () => Effect.fail(new PlaylistStatusWorkerPending())),
      Match.when('conflict', () => Effect.fail(new PlaylistStatusWorkerPending())),
      Match.when('invalid_input', () => Effect.fail(new PlaylistStatusWorkerPending())),
      Match.exhaustive,
    )

  return yield* Match.value(decision).pipe(
    Match.when('unsupported', () => Effect.fail(new PlaylistStatusWorkerNotEnabled())),
    Match.when('terminal_ack', () =>
      Effect.succeed({
        status: 'terminal' as const,
        operationId: parsed.operationId,
        providerCalls: 0,
      }),
    ),
    Match.when('enrichment_orchestrator', () =>
      Effect.gen(function* () {
        const enrichTrack = yield* Effect.serviceOption(PlaylistTrackEnrichmentService)

        if (Option.isNone(enrichTrack)) return yield* unavailable()

        const result = yield* resolvePlaylistEnrichmentOrchestrator({
          database: db.$client,
          now,
          enrichTrack: enrichTrack.value,
        })({
          operationId: parsed.operationId,
          maxProviderCalls: parsed.maxProviderCalls ?? 8,
        })

        return yield* finish(result)
      }),
    ),
    Match.when('import_orchestrator', () =>
      Effect.gen(function* () {
        if (status.phase !== 'importing') return yield* conflict()

        const result = yield* resolvePlaylistImportOrchestrator({
          database: db.$client,
          identity,
          snapshots,
          now,
        })({
          operationId: parsed.operationId,
          maxProviderCalls: parsed.maxProviderCalls ?? 8,
        })

        return yield* finish(result)
      }),
    ),
    Match.when('sync_orchestrator', () =>
      Effect.gen(function* () {
        if (status.phase !== 'importing') return yield* conflict()

        const result = yield* resolvePlaylistSyncOrchestrator({
          database: db.$client,
          snapshots,
          now,
        })({
          operationId: parsed.operationId,
          maxProviderCalls: parsed.maxProviderCalls ?? 8,
        })

        return yield* finish(result)
      }),
    ),
    Match.exhaustive,
  )
})
