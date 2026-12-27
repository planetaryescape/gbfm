import { Effect, Result, Schema } from 'effect'

import { Database } from '@/db/layer'
import { McpToolError } from '@/mcp/contracts'
import {
  PlaylistEnrichmentJob,
  PlaylistEnrichmentQueue,
} from '@/services/playlist-enrichment-queue'

import { readPlaylistAcceptedIntent } from './accepted-intent'
import { resolvePlaylistWorkerImportStatus } from './service'
import { selectPlaylistStatusImplementation } from './worker-selection'

export class PlaylistStatusWorkerNotEnabled extends Schema.TaggedError<
  PlaylistStatusWorkerNotEnabled,
  { readonly brand: unique symbol }
>()('PlaylistStatusWorkerNotEnabled', {}) {}

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const inputSchema = Schema.Struct({
  limit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10 })),
  implementation: Schema.optionalKey(Schema.Literals(['any', 'selected'])),
})

const dueRow = Schema.Struct({
  operationId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  revision: count,
  playlistId: Schema.NonEmptyString.check(
    Schema.isMaxLength(200),
    Schema.makeFilter((value) => !value.includes('\u0000')),
  ),
})

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist enrichment outbox unavailable.' })

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid playlist enrichment outbox input.' })

export const dispatchPlaylistEnrichmentOutbox = Effect.fn('playlist.dispatchEnrichmentOutbox')(
  function* (raw: Schema.Json) {
    const db = yield* Database
    const queue = yield* PlaylistEnrichmentQueue

    const input = yield* Schema.decodeUnknownEffect(inputSchema, { onExcessProperty: 'error' })(
      raw,
    ).pipe(Effect.mapError(invalid))

    const rows = yield* Effect.tryPromise({
      try: async () => {
        const result = await db.$client
          .prepare(`SELECT operation_id AS operationId,revision,playlist_id AS playlistId
            FROM playlist_import_statuses
            WHERE phase='enrichment_pending' AND dispatch_state='pending'
              AND next_dispatch_at<=CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
            ORDER BY next_dispatch_at,operation_id LIMIT ?`)
          .bind(input.limit)
          .all<unknown>()

        return result.results
      },
      catch: unavailable,
    }).pipe(
      Effect.flatMap((value) =>
        Schema.decodeUnknownEffect(Schema.Array(dueRow))(value).pipe(Effect.mapError(unavailable)),
      ),
    )

    let dispatched = 0
    let skipped = 0
    let sendFailed = 0

    for (const candidate of rows) {
      const status = yield* resolvePlaylistWorkerImportStatus({
        operationId: candidate.operationId,
      }).pipe(Effect.result)

      if (Result.isFailure(status)) {
        skipped += 1
        continue
      }

      const intent = yield* readPlaylistAcceptedIntent({
        operationId: candidate.operationId,
      }).pipe(Effect.result)

      if (Result.isFailure(intent)) {
        skipped += 1
        continue
      }

      if (
        input.implementation === 'selected' &&
        selectPlaylistStatusImplementation({
          mode: intent.success.mode,
          phase: 'enrichment_pending',
        }) === 'unsupported'
      ) {
        skipped += 1
        continue
      }

      const noted = yield* status.success
        .noteDispatchAttempt({
          operationId: candidate.operationId,
          expectedRevision: candidate.revision,
        })
        .pipe(Effect.result)

      if (Result.isFailure(noted)) {
        skipped += 1
        continue
      }

      if (!noted.success.playlistId) {
        skipped += 1
        continue
      }

      const job = PlaylistEnrichmentJob.make({
        playlistId: noted.success.playlistId,
        reason: intent.success.mode === 'sync' ? 'manual' : 'after_import',
        operationId: candidate.operationId,
        dispatchAttempts: noted.success.dispatchAttempts,
      })

      const sent = yield* queue.enqueue(job).pipe(Effect.result)

      if (Result.isFailure(sent)) {
        sendFailed += 1
        continue
      }

      yield* status.success
        .acknowledgeDispatch({
          operationId: candidate.operationId,
          expectedRevision: noted.success.revision,
        })
        .pipe(Effect.result)

      dispatched += 1
    }

    return {
      scanned: rows.length,
      dispatched,
      skipped,
      sendFailed,
    }
  },
)
