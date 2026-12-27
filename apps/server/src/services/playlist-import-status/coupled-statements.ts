import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Schema } from 'effect'

import { playlistImportWorkerFence } from './statements'
import type { ResolvedPlaylistWorkerAuthority } from './worker-authority'

const databaseNow = sql`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const playlistId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const trackId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const uuid = Schema.String.check(Schema.isUUID(4))

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const worker = Schema.Struct({
  attemptId: uuid,
  generation: count,
  phase: Schema.Literals(['importing', 'enriching']),
})

const child = Schema.Struct({ attemptId: uuid })

const statusSnapshot = Schema.Struct({
  operationId,
  expectedRevision: count,
  playlistId,
  playlistRevision: count,
  enrichmentProcessed: count,
  enrichmentFailed: count,
  enrichmentTotal: Schema.NullOr(count),
  cursorPosition: Schema.NullOr(count),
  cursorTrackId: Schema.NullOr(uuid),
})

const progress = Schema.Struct({
  processed: count,
  failed: count,
  total: count,
  cursorPosition: count,
  cursorTrackId: uuid,
  playlistRevision: count,
}).check(
  Schema.makeFilter((value) => value.failed <= value.processed && value.total >= value.processed),
)

const membership = Schema.Struct({
  playlistId,
  expectedPlaylistRevision: count,
  trackId,
  position: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 499 })),
})

const coupledGuard = (
  authority: ResolvedPlaylistWorkerAuthority,
  checkedWorker: typeof worker.Type,
  childFence: SQL,
) => sql`(${authority.liveGuard})
  AND (${playlistImportWorkerFence({
    operationId: authority.operationId,
    namespace: authority,
    attemptId: checkedWorker.attemptId,
    generation: checkedWorker.generation,
    phase: checkedWorker.phase,
  })})
  AND (${childFence})`

export const playlistImportCoupledProgressPlan = (input: {
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
  readonly status: typeof statusSnapshot.Type
  readonly progress: typeof progress.Type
}) => {
  const checkedWorker = Schema.decodeUnknownSync(worker)(input.worker)
  const checkedChild = Schema.decodeUnknownSync(child)(input.child)
  const status = Schema.decodeUnknownSync(statusSnapshot)(input.status)
  const checkedProgress = Schema.decodeUnknownSync(progress)(input.progress)

  if (checkedWorker.phase !== 'enriching') throw new Error('Invalid playlist coupled worker phase')

  if (
    status.operationId !== input.authority.operationId ||
    checkedProgress.playlistRevision < status.playlistRevision ||
    checkedProgress.processed < status.enrichmentProcessed ||
    checkedProgress.failed < status.enrichmentFailed ||
    (status.enrichmentTotal !== null && checkedProgress.total !== status.enrichmentTotal)
  )
    throw new Error('Invalid playlist coupled progress snapshot')

  const guard = coupledGuard(input.authority, checkedWorker, input.child.fence)

  const statement = input.prepare(sql`UPDATE playlist_import_statuses
    SET enrichment_processed=${checkedProgress.processed},enrichment_failed=${checkedProgress.failed},
      enrichment_total=${checkedProgress.total},cursor_position=${checkedProgress.cursorPosition},
      cursor_track_id=${checkedProgress.cursorTrackId},playlist_revision=${checkedProgress.playlistRevision},
      revision=revision+1,last_attempt_id=${checkedChild.attemptId},updated_at=${databaseNow}
    WHERE operation_id=${status.operationId}
      AND revision=${status.expectedRevision} AND phase='enriching'
      AND playlist_id=${status.playlistId} AND playlist_revision=${status.playlistRevision}
      AND enrichment_processed=${status.enrichmentProcessed}
      AND enrichment_failed=${status.enrichmentFailed}
      AND enrichment_total IS ${status.enrichmentTotal}
      AND cursor_position IS ${status.cursorPosition}
      AND cursor_track_id IS ${status.cursorTrackId}
      AND (${guard})`)

  const assertApplied = sql`EXISTS (SELECT 1 FROM playlist_import_statuses current
    WHERE current.operation_id=${status.operationId}
      AND current.revision=${status.expectedRevision + 1}
      AND current.phase='enriching'
      AND current.playlist_id=${status.playlistId}
      AND current.playlist_revision=${checkedProgress.playlistRevision}
      AND current.enrichment_processed=${checkedProgress.processed}
      AND current.enrichment_failed=${checkedProgress.failed}
      AND current.enrichment_total IS ${checkedProgress.total}
      AND current.cursor_position=${checkedProgress.cursorPosition}
      AND current.cursor_track_id=${checkedProgress.cursorTrackId}
      AND current.last_attempt_id=${checkedChild.attemptId})`

  return { statements: [statement] as const, assertApplied }
}

export const playlistImportCoupledMembershipPlan = (input: {
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
  readonly membership: typeof membership.Type
}) => {
  const checkedWorker = Schema.decodeUnknownSync(worker)(input.worker)
  const checkedChild = Schema.decodeUnknownSync(child)(input.child)
  const checkedMembership = Schema.decodeUnknownSync(membership)(input.membership)
  const guard = coupledGuard(input.authority, checkedWorker, input.child.fence)
  const nextRevision = checkedMembership.expectedPlaylistRevision + 1

  const statements = [
    input.prepare(sql`UPDATE music_playlists
      SET revision=revision+1,last_operation_id=${checkedChild.attemptId},updatedAt=${databaseNow}
      WHERE id=${checkedMembership.playlistId} AND revision=${checkedMembership.expectedPlaylistRevision}
        AND revision<${Number.MAX_SAFE_INTEGER} AND (${guard})`),
    input.prepare(sql`INSERT INTO music_playlist_tracks (playlistId,trackId,position,addedAt)
      SELECT ${checkedMembership.playlistId},${checkedMembership.trackId},${checkedMembership.position},${databaseNow}
      WHERE EXISTS (SELECT 1 FROM music_playlists
        WHERE id=${checkedMembership.playlistId} AND revision=${nextRevision}
          AND last_operation_id=${checkedChild.attemptId} AND (${guard}))
      ON CONFLICT(playlistId,trackId) DO UPDATE SET position=excluded.position`),
  ] as const

  const assertApplied = sql`EXISTS (SELECT 1 FROM music_playlists
      WHERE id=${checkedMembership.playlistId} AND revision=${nextRevision}
        AND last_operation_id=${checkedChild.attemptId})
    AND EXISTS (SELECT 1 FROM music_playlist_tracks
      WHERE playlistId=${checkedMembership.playlistId} AND trackId=${checkedMembership.trackId}
        AND position=${checkedMembership.position})`

  return { statements, assertApplied, nextPlaylistRevision: nextRevision }
}

const importWorker = Schema.Struct({
  attemptId: uuid,
  generation: count,
  phase: Schema.Literal('importing'),
})

const importProgress = Schema.Struct({
  processed: count,
  failed: count,
  cursorPosition: count,
  playlistRevision: count,
}).check(Schema.makeFilter((value) => value.failed <= value.processed))

const importStatusSnapshot = Schema.Struct({
  operationId,
  expectedRevision: count,
  playlistId,
  playlistRevision: count,
  importedProcessed: count,
  importFailed: count,
  importedTotal: count,
  providerSnapshotVersion: Schema.NonEmptyString.check(
    Schema.isMaxLength(2048),
    Schema.makeFilter((value) => !value.includes('\u0000')),
  ),
  providerCursorPosition: count,
})

export const playlistImportCoupledImportProgressPlan = (input: {
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof importWorker.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
  readonly status: typeof importStatusSnapshot.Type
  readonly progress: typeof importProgress.Type
}) => {
  const checkedWorker = Schema.decodeUnknownSync(importWorker)(input.worker)
  const checkedChild = Schema.decodeUnknownSync(child)(input.child)
  const status = Schema.decodeUnknownSync(importStatusSnapshot)(input.status)
  const progress = Schema.decodeUnknownSync(importProgress)(input.progress)

  if (
    status.operationId !== input.authority.operationId ||
    progress.processed < status.importedProcessed ||
    progress.failed < status.importFailed ||
    progress.processed > status.importedTotal ||
    progress.playlistRevision < status.playlistRevision ||
    progress.cursorPosition <= status.providerCursorPosition
  )
    throw new Error('Invalid playlist coupled import progress snapshot')

  const guard = sql`(${input.authority.liveGuard})
    AND (${playlistImportWorkerFence({
      operationId: input.authority.operationId,
      namespace: input.authority,
      attemptId: checkedWorker.attemptId,
      generation: checkedWorker.generation,
      phase: checkedWorker.phase,
    })})
    AND (${input.child.fence})`

  const statement = input.prepare(sql`UPDATE playlist_import_statuses
    SET imported_processed=${progress.processed},import_failed=${progress.failed},
      provider_cursor_position=${progress.cursorPosition},playlist_revision=${progress.playlistRevision},
      revision=revision+1,last_attempt_id=${checkedChild.attemptId},updated_at=${databaseNow}
    WHERE operation_id=${status.operationId}
      AND revision=${status.expectedRevision} AND phase='importing'
      AND playlist_id=${status.playlistId} AND playlist_revision=${status.playlistRevision}
      AND imported_processed=${status.importedProcessed}
      AND import_failed=${status.importFailed}
      AND imported_total IS ${status.importedTotal}
      AND provider_snapshot_version=${status.providerSnapshotVersion}
      AND provider_cursor_position=${status.providerCursorPosition}
      AND (${guard})`)

  const assertApplied = sql`EXISTS (SELECT 1 FROM playlist_import_statuses current
    WHERE current.operation_id=${status.operationId}
      AND current.revision=${status.expectedRevision + 1}
      AND current.phase='importing'
      AND current.playlist_id=${status.playlistId}
      AND current.playlist_revision=${progress.playlistRevision}
      AND current.imported_processed=${progress.processed}
      AND current.import_failed=${progress.failed}
      AND current.imported_total IS ${status.importedTotal}
      AND current.provider_snapshot_version=${status.providerSnapshotVersion}
      AND current.provider_cursor_position=${progress.cursorPosition}
      AND current.last_attempt_id=${checkedChild.attemptId})`

  return { statements: [statement] as const, assertApplied }
}

const syncRefreshWorker = Schema.Struct({
  attemptId: uuid,
  generation: count,
  phase: Schema.Literal('importing'),
})

const syncRefreshStatus = Schema.Struct({
  operationId,
  expectedRevision: count,
  playlistId,
  playlistRevision: count,
})

/** Couple the playlist metadata refresh receipt to the exact importing worker/status row.
 * No domain membership is touched; the status-only revision bump proves the worker still
 * owns the pinned accepted operation inside the same child receipt batch.
 */
export const playlistImportCoupledSyncRefreshPlan = (input: {
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof syncRefreshWorker.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
  readonly status: typeof syncRefreshStatus.Type
}) => {
  const checkedWorker = Schema.decodeUnknownSync(syncRefreshWorker)(input.worker)
  const checkedChild = Schema.decodeUnknownSync(child)(input.child)
  const status = Schema.decodeUnknownSync(syncRefreshStatus)(input.status)

  if (status.operationId !== input.authority.operationId)
    throw new Error('Invalid playlist sync refresh status snapshot')

  const guard = coupledGuard(input.authority, checkedWorker, input.child.fence)

  const statement = input.prepare(sql`UPDATE playlist_import_statuses
    SET revision=revision+1,last_attempt_id=${checkedChild.attemptId},updated_at=${databaseNow}
    WHERE operation_id=${status.operationId}
      AND revision=${status.expectedRevision} AND phase='importing'
      AND playlist_id=${status.playlistId} AND playlist_revision=${status.playlistRevision}
      AND (${guard})`)

  const assertApplied = sql`EXISTS (SELECT 1 FROM playlist_import_statuses current
    WHERE current.operation_id=${status.operationId}
      AND current.revision=${status.expectedRevision + 1}
      AND current.phase='importing'
      AND current.playlist_id=${status.playlistId}
      AND current.playlist_revision=${status.playlistRevision}
      AND current.last_attempt_id=${checkedChild.attemptId})`

  return {
    statements: [statement] as const,
    assertApplied,
    statusRevision: status.expectedRevision + 1,
  }
}
