import { sql } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import type { CommandCheckpoint } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'
import type { OperationContext } from '@/mcp/operations/store'

import { resolvePlaylistWorkerAuthority } from './worker-authority'

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const targetPlaylistId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const sourceKey = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.isPattern(
    /^(?:url:sha256:[a-f0-9]{64}|spotify:playlist:[A-Za-z0-9]{1,256}|deezer:playlist:[0-9]{1,256}|youtube:playlist:[A-Za-z0-9_-]{1,256})$/,
  ),
)

const overwritePolicy = Schema.Literals(['preserve', 'replace_members', 'refresh_links'])

export const PlaylistAcceptedIntent = Schema.Struct({
  mode: Schema.Literals(['import', 'sync']),
  sourceKey,
  targetPlaylistId: Schema.NullOr(targetPlaylistId),
  targetRevision: Schema.NullOr(count),
  itemLimit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })),
  pageLimit: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
  overwritePolicy,
  initialCursorOffset: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 })),
}).check(
  Schema.makeFilter(
    (value) =>
      (value.targetPlaylistId === null) === (value.targetRevision === null) &&
      ((value.mode === 'import' && value.overwritePolicy !== 'refresh_links') ||
        (value.mode === 'sync' &&
          value.targetPlaylistId !== null &&
          value.overwritePolicy === 'refresh_links')),
  ),
)

export type PlaylistAcceptedIntent = typeof PlaylistAcceptedIntent.Type

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const acceptedIntentRow = Schema.Struct({
  operationId,
  ...PlaylistAcceptedIntent.fields,
})

const jobStatusRow = Schema.Struct({
  operationId,
  phase: Schema.Literals(['enrichment_pending', 'enriching']),
  dispatchState: Schema.Literals(['pending', 'sent']),
  dispatchAttempts: count,
  playlistId: targetPlaylistId,
  playlistRevision: count,
  cursorPosition: Schema.NullOr(count),
  cursorTrackId: Schema.NullOr(Schema.String.check(Schema.isUUID(4))),
  revision: count,
})

const operationInput = Schema.Struct({ operationId })

const jobLocator = Schema.Struct({
  operationId,
  dispatchAttempts: count,
})

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid playlist accepted intent input.' })

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist accepted intent unavailable.' })

const conflict = () =>
  new McpToolError({ code: 'conflict', message: 'Playlist accepted intent is stale.' })

const notFound = () =>
  new McpToolError({ code: 'not_found', message: 'Playlist accepted intent not found.' })

export const playlistImportAcceptedIntentStatement = (input: {
  readonly ctx: OperationContext
  readonly authority: CommandCheckpoint
  readonly intent: unknown
}) => {
  const decoded = Schema.decodeUnknownSync(PlaylistAcceptedIntent)(input.intent)
  const now = sql`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

  return input.ctx.prepare(sql`INSERT INTO playlist_import_accepted_intents
    (operation_id,mode,source_key,target_playlist_id,target_revision,item_limit,page_limit,overwrite_policy,initial_cursor_offset,created_at)
    SELECT ${input.ctx.operationId},${decoded.mode},${decoded.sourceKey},
      ${decoded.targetPlaylistId},${decoded.targetRevision},${decoded.itemLimit},${decoded.pageLimit},
      ${decoded.overwritePolicy},${decoded.initialCursorOffset},${now}
    WHERE (${input.ctx.fence}) AND (${input.authority.liveGuard})
      AND EXISTS (SELECT 1 FROM playlist_import_statuses s
        WHERE s.operation_id=${input.ctx.operationId} AND s.last_attempt_id=${input.ctx.attemptId}
          AND s.actor_id=${input.authority.actorId} AND s.client_id=${input.authority.clientId}
          AND s.resource=${input.authority.resource})`)
}

export const readPlaylistAcceptedIntent = Effect.fn('playlist.readAcceptedIntent')(function* (
  raw: Schema.Json,
) {
  const db = yield* Database

  const input = yield* Schema.decodeUnknownEffect(operationInput, {
    onExcessProperty: 'error',
  })(raw).pipe(Effect.mapError(invalid))

  const row = yield* Effect.tryPromise({
    try: () =>
      db.get(sql`SELECT operation_id AS operationId,mode,source_key AS sourceKey,
          target_playlist_id AS targetPlaylistId,target_revision AS targetRevision,
          item_limit AS itemLimit,page_limit AS pageLimit,overwrite_policy AS overwritePolicy,
          initial_cursor_offset AS initialCursorOffset
        FROM playlist_import_accepted_intents WHERE operation_id=${input.operationId}`),
    catch: unavailable,
  })

  if (!row) return yield* notFound()

  return yield* Schema.decodeUnknownEffect(acceptedIntentRow)(row).pipe(
    Effect.mapError(() => unavailable()),
  )
})

export const loadPlaylistAcceptedWorkerJob = Effect.fn('playlist.loadAcceptedWorkerJob')(function* (
  raw: Schema.Json,
) {
  const db = yield* Database

  const input = yield* Schema.decodeUnknownEffect(jobLocator, { onExcessProperty: 'error' })(
    raw,
  ).pipe(Effect.mapError(invalid))

  const status = yield* Effect.tryPromise({
    try: () =>
      db.get(sql`SELECT operation_id AS operationId,phase,dispatch_state AS dispatchState,
          dispatch_attempts AS dispatchAttempts,playlist_id AS playlistId,
          playlist_revision AS playlistRevision,cursor_position AS cursorPosition,
          cursor_track_id AS cursorTrackId,revision
        FROM playlist_import_statuses WHERE operation_id=${input.operationId}`),
    catch: unavailable,
  })

  if (!status) return yield* notFound()

  const decodedStatus = yield* Schema.decodeUnknownEffect(jobStatusRow)(status).pipe(
    Effect.mapError(() => conflict()),
  )

  if (decodedStatus.dispatchAttempts !== input.dispatchAttempts) return yield* conflict()

  const intent = yield* readPlaylistAcceptedIntent({ operationId: input.operationId })

  if (intent.operationId !== input.operationId) return yield* conflict()

  const authority = yield* resolvePlaylistWorkerAuthority({ operationId: input.operationId })

  yield* authority.checkpoint([
    'catalogue:write',
    'catalogue:import',
    'providers:read',
    'playlists:write',
  ])

  return {
    operationId: input.operationId,
    dispatchAttempts: input.dispatchAttempts,
    status: decodedStatus,
    intent,
    authority,
  }
})
