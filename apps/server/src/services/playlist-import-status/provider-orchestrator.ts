import type { D1Database } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Option, Result, Schema } from 'effect'

import { Database, makeDatabaseClient } from '@/db/layer'
import type { CommandCheckpoint } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'
import { MusicImportArtwork } from '@/mcp/music-import/artwork'
import { canonicalJson, digest, prepareOperationStatement } from '@/mcp/operations/persistence'
import type { JsonValue, OperationOutcome } from '@/mcp/operations/store'
import type { CanonicalMusicIdentityService } from '@/services/canonical-music-identity'
import {
  makeGuardedSpotifyImport,
  spotifyImportNormalizedInput,
  type GuardedSpotifyImportInput,
} from '@/services/canonical-music-identity/guarded-spotify-import'
import type {
  SpotifyPlaylistSnapshotError,
  SpotifyPlaylistPageInput,
  SpotifyPlaylistSnapshotPage,
} from '@/services/canonical-music-identity/spotify-playlist-snapshot'
import type { SpotifySourceSnapshotProvider } from '@/services/canonical-music-identity/spotify-snapshot'

import { readPlaylistAcceptedIntent } from './accepted-intent'
import {
  playlistImportCoupledImportProgressPlan,
  playlistImportCoupledMembershipPlan,
} from './coupled-statements'
import {
  PlaylistItemIntentItem,
  playlistImportItemIntentOutcomeAssertion,
  playlistImportItemIntentOutcomeStatement,
  playlistImportItemIntentPendingAssertion,
  playlistImportItemIntentPendingStatement,
} from './item-intents'
import { resolvePlaylistWorkerImportStatus } from './service'
import { resolvePlaylistWorkerAuthority } from './worker-authority'

export type PlaylistImportSnapshots = {
  readonly metadata: SpotifySourceSnapshotProvider
  readonly playlistPage: (
    input: SpotifyPlaylistPageInput,
  ) => Effect.Effect<SpotifyPlaylistSnapshotPage, SpotifyPlaylistSnapshotError>
}

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const uuid = Schema.String.check(Schema.isUUID(4))

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const identifier = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const snapshotVersion = Schema.NonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const request = Schema.Struct({
  operationId,
  maxProviderCalls: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 20 })),
  ),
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
  importedProcessed: count,
  importFailed: count,
  importedTotal: Schema.NullOr(count),
  providerSnapshotVersion: Schema.NullOr(snapshotVersion),
  providerCursorPosition: Schema.NullOr(count),
})

const itemRow = Schema.Struct({
  ...PlaylistItemIntentItem.fields,
  overwriteFields: Schema.fromJsonString(PlaylistItemIntentItem.fields.overwriteFields),
  state: Schema.Literals(['pending', 'completed', 'failed']),
})

const importReceipt = Schema.Struct({
  entityType: Schema.Literals(['track', 'playlist']),
  entityId: identifier,
  sourceKey: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  created: Schema.Boolean,
  artwork: Schema.Literals(['preserved', 'pending']),
})

export type PlaylistImportOrchestrationResult = {
  readonly status:
    | 'completed'
    | 'in_progress'
    | 'unavailable'
    | 'access_denied'
    | 'conflict'
    | 'invalid_input'
    | 'failed'
  readonly operationId: string
  readonly phase?: string
  readonly processed?: number
  readonly failed?: number
  readonly total?: number | null
  readonly cursorPosition?: number | null
  readonly providerSnapshotVersion?: string | null
  readonly providerCalls?: number
  readonly failureCode?: string | null
}

const providerScopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
] as const

const adoUnavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist provider unavailable.' })

const staleRequestId = async (...parts: ReadonlyArray<string>) => {
  const hex = await digest(canonicalJson(parts))
  const h = hex.slice(0, 32)

  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`
}

const failureResult = (
  operationIdValue: string,
  error: McpToolError,
  providerCalls: number,
): PlaylistImportOrchestrationResult => {
  const status = Match.value(error.code).pipe(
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
  )

  return { status, operationId: operationIdValue, providerCalls }
}

export const resolvePlaylistImportOrchestrator = (dependencies: {
  readonly database: D1Database
  readonly identity: CanonicalMusicIdentityService
  readonly snapshots: PlaylistImportSnapshots
  readonly now: () => number
}) => {
  const db = makeDatabaseClient(dependencies.database)
  const prepare = (statement: SQL) => prepareOperationStatement(dependencies.database, statement)

  const guardedImport = makeGuardedSpotifyImport({
    database: dependencies.database,
    identity: dependencies.identity,
    snapshots: dependencies.snapshots.metadata,
  })

  const root = Effect.fn('playlist.providerRoot')(function* (operationIdValue: string) {
    const row = yield* Effect.tryPromise({
      try: () =>
        db.get(sql`SELECT operation_id AS operationId,phase,revision,attempt_id AS attemptId,
            generation,lease_until AS leaseUntil,
            CASE WHEN lease_until > CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
              THEN 1 ELSE 0 END AS leaseActive,
            playlist_id AS playlistId,playlist_revision AS playlistRevision,
            imported_processed AS importedProcessed,import_failed AS importFailed,
            imported_total AS importedTotal,
            provider_snapshot_version AS providerSnapshotVersion,
            provider_cursor_position AS providerCursorPosition
          FROM playlist_import_statuses WHERE operation_id=${operationIdValue}`),
      catch: adoUnavailable,
    })

    if (row === undefined)
      return yield* new McpToolError({ code: 'not_found', message: 'Playlist status not found.' })

    return yield* Schema.decodeUnknownEffect(rootStatusRow)(row).pipe(
      Effect.mapError(
        () => new McpToolError({ code: 'conflict', message: 'Playlist status invalid.' }),
      ),
    )
  })

  return Effect.fn('playlist.providerOrchestrator')(function* (
    raw: Schema.Json,
  ): Effect.fn.Return<PlaylistImportOrchestrationResult> {
    const parsed = yield* Schema.decodeUnknownEffect(request, { onExcessProperty: 'error' })(
      raw,
    ).pipe(Effect.result)

    if (Result.isFailure(parsed)) {
      const fallback = Schema.decodeUnknownOption(Schema.Struct({ operationId: Schema.String }))(
        raw,
      )

      return {
        status: 'invalid_input',
        operationId: Option.isSome(fallback) ? fallback.value.operationId : 'invalid',
      }
    }

    const operationIdValue = parsed.success.operationId
    const maxProviderCalls = parsed.success.maxProviderCalls ?? 8
    let providerCalls = 0

    const consumeProviderCall = () => {
      if (providerCalls >= maxProviderCalls) return false
      providerCalls += 1

      return true
    }

    const intent = yield* readPlaylistAcceptedIntent({ operationId: operationIdValue }).pipe(
      Effect.provideService(Database, db),
      Effect.result,
    )

    if (Result.isFailure(intent))
      return failureResult(operationIdValue, intent.failure, providerCalls)

    if (intent.success.mode !== 'import')
      return { status: 'invalid_input', operationId: operationIdValue, providerCalls }

    const authority = yield* resolvePlaylistWorkerAuthority({
      operationId: operationIdValue,
    }).pipe(Effect.provideService(Database, db), Effect.result)

    if (Result.isFailure(authority))
      return failureResult(operationIdValue, authority.failure, providerCalls)

    const live = yield* authority.success.checkpoint(providerScopes).pipe(Effect.result)

    if (Result.isFailure(live)) return failureResult(operationIdValue, live.failure, providerCalls)

    const lifecycle = yield* resolvePlaylistWorkerImportStatus({
      operationId: operationIdValue,
    }).pipe(Effect.provideService(Database, db), Effect.result)

    if (Result.isFailure(lifecycle))
      return failureResult(operationIdValue, lifecycle.failure, providerCalls)

    const status = lifecycle.success
    const current = yield* root(operationIdValue).pipe(Effect.result)

    if (Result.isFailure(current))
      return failureResult(operationIdValue, current.failure, providerCalls)

    const snapshot = (value: typeof current.success) => ({
      status: 'completed' as const,
      operationId: operationIdValue,
      phase: value.phase,
      processed: value.importedProcessed,
      total: value.importedTotal,
      cursorPosition: value.providerCursorPosition,
      providerSnapshotVersion: value.providerSnapshotVersion,
      providerCalls,
    })

    const failedPhase = (phase: string) => ({
      status: 'failed' as const,
      operationId: operationIdValue,
      phase,
      processed: current.success.importedProcessed,
      total: current.success.importedTotal,
      providerCalls,
    })

    const conflictPhase = {
      status: 'conflict' as const,
      operationId: operationIdValue,
      providerCalls,
    }

    const phaseResult = Match.value(current.success.phase).pipe(
      Match.when('importing', () => undefined),
      Match.when('enrichment_pending', () => snapshot(current.success)),
      Match.when('completed', () => snapshot(current.success)),
      Match.when('failed', () => failedPhase(current.success.phase)),
      Match.when('interrupted', () => failedPhase(current.success.phase)),
      Match.when('retired', () => failedPhase(current.success.phase)),
      Match.when('enriching', () => conflictPhase),
      Match.when('partial', () => conflictPhase),
      Match.exhaustive,
    )

    if (phaseResult !== undefined) return phaseResult

    if (!current.success.attemptId || current.success.leaseActive !== 1)
      return { status: 'conflict', operationId: operationIdValue, providerCalls }

    const worker = {
      attemptId: current.success.attemptId,
      generation: current.success.generation,
      phase: 'importing' as const,
    }

    const workerInput = () => ({
      operationId: operationIdValue,
      attemptId: worker.attemptId,
      generation: worker.generation,
      phase: worker.phase,
    })

    const failImport = (
      failureCode:
        | 'provider_unavailable'
        | 'source_changed'
        | 'authority_denied'
        | 'target_changed'
        | 'status_unavailable'
        | 'interrupted',
      latest: typeof current.success,
    ) =>
      status
        .failImport({
          ...workerInput(),
          expectedRevision: latest.revision,
          failureCode,
        })
        .pipe(
          Effect.as({
            status: 'failed' as const,
            operationId: operationIdValue,
            failureCode,
            processed: latest.importedProcessed,
            total: latest.importedTotal,
            providerCalls,
          }),
          Effect.catch(() =>
            Effect.succeed({
              status: 'conflict' as const,
              operationId: operationIdValue,
              providerCalls,
            }),
          ),
        )

    let latest = current.success

    if (latest.playlistId === null) {
      if (!consumeProviderCall())
        return { status: 'in_progress', operationId: operationIdValue, providerCalls }

      const playlistRequestId = yield* Effect.promise(() =>
        staleRequestId(operationIdValue, intent.success.sourceKey, 'playlist'),
      )

      const playlistCommand: GuardedSpotifyImportInput = {
        key: {
          actorId: authority.success.actorId,
          clientId: authority.success.clientId,
          resource: authority.success.resource,
          operation: 'playlist_spotify_playlist_import',
          requestId: playlistRequestId,
        },
        checkpoint: authority.success.checkpoint,
        sourceKey: intent.success.sourceKey,
        entityType: 'playlist',
        artworkDelivery: intent.success.overwritePolicy === 'preserve' ? 'preserve' : 'best_effort',
      }

      const imported = yield* guardedImport(playlistCommand).pipe(Effect.result)

      if (Result.isFailure(imported))
        return failureResult(operationIdValue, imported.failure, providerCalls)

      if (imported.success.status !== 'applied' && imported.success.status !== 'replayed')
        return Match.value(imported.success.status).pipe(
          Match.when('access_denied', () => ({
            status: 'access_denied' as const,
            operationId: operationIdValue,
            providerCalls,
          })),
          Match.when('unavailable', () => ({
            status: 'unavailable' as const,
            operationId: operationIdValue,
            providerCalls,
          })),
          Match.when('conflict', () => ({
            status: 'conflict' as const,
            operationId: operationIdValue,
            failureCode: 'target_changed' as const,
            providerCalls,
          })),
          Match.when('expired', () => ({
            status: 'failed' as const,
            operationId: operationIdValue,
            failureCode: 'target_changed' as const,
            providerCalls,
          })),
          Match.when('invalid_input', () => ({
            status: 'failed' as const,
            operationId: operationIdValue,
            failureCode: 'target_changed' as const,
            providerCalls,
          })),
          Match.when('not_found', () => ({
            status: 'failed' as const,
            operationId: operationIdValue,
            failureCode: 'target_changed' as const,
            providerCalls,
          })),
          Match.exhaustive,
        )

      const outcomeResult = yield* Schema.decodeUnknownEffect(importReceipt)(
        imported.success.outcome.result,
      ).pipe(Effect.result)

      if (
        Result.isFailure(outcomeResult) ||
        outcomeResult.success.entityType !== 'playlist' ||
        outcomeResult.success.sourceKey !== intent.success.sourceKey
      )
        return { status: 'unavailable', operationId: operationIdValue, providerCalls }

      const importedRevision = yield* Schema.decodeUnknownEffect(Schema.Int)(
        imported.success.outcome.revision,
      ).pipe(
        Effect.result,
        Effect.map((result) => (Result.isSuccess(result) ? result.success : undefined)),
      )

      if (importedRevision === undefined)
        return { status: 'unavailable', operationId: operationIdValue, providerCalls }

      let playlistRevision = importedRevision

      if (
        intent.success.targetPlaylistId !== null &&
        intent.success.targetPlaylistId !== outcomeResult.success.entityId
      )
        return yield* failImport('target_changed', latest)

      if (outcomeResult.success.artwork === 'pending') {
        const artwork = yield* Effect.serviceOption(MusicImportArtwork)

        if (Option.isNone(artwork))
          return { status: 'unavailable', operationId: operationIdValue, providerCalls }

        const recovered = yield* artwork.value
          .run(
            {
              key: playlistCommand.key,
              normalizedInput: spotifyImportNormalizedInput(playlistCommand),
              sourceKey: intent.success.sourceKey,
              checkpoint: () => authority.success.checkpoint(providerScopes),
            },
            true,
          )
          .pipe(Effect.result)

        if (Result.isFailure(recovered)) {
          if (recovered.failure.code === 'access_denied')
            return { status: 'access_denied', operationId: operationIdValue, providerCalls }

          return { status: 'unavailable', operationId: operationIdValue, providerCalls }
        }

        if (recovered.success.phase !== 'delivered')
          return yield* failImport(
            recovered.success.failureCode === 'stale_revision'
              ? 'target_changed'
              : 'provider_unavailable',
            latest,
          )

        if (recovered.success.associatedRevision !== null)
          playlistRevision = recovered.success.associatedRevision
      }

      const bound = yield* status
        .bindProviderPlaylist({
          ...workerInput(),
          expectedRevision: latest.revision,
          playlistId: outcomeResult.success.entityId,
          playlistRevision,
        })
        .pipe(Effect.result)

      if (Result.isFailure(bound))
        return failureResult(operationIdValue, bound.failure, providerCalls)

      const reloaded = yield* root(operationIdValue).pipe(Effect.result)

      if (Result.isFailure(reloaded))
        return failureResult(operationIdValue, reloaded.failure, providerCalls)
      latest = reloaded.success
    }

    const initialCursor = intent.success.initialCursorOffset

    if (latest.providerSnapshotVersion === null) {
      if (!consumeProviderCall())
        return { status: 'in_progress', operationId: operationIdValue, providerCalls }

      const page = yield* dependencies.snapshots
        .playlistPage({
          sourceKey: intent.success.sourceKey,
          offset: 0,
          limit: intent.success.pageLimit,
        })
        .pipe(Effect.result)

      if (Result.isFailure(page)) {
        if (page.failure.reason === 'invalid_input' || page.failure.reason === 'changed')
          return yield* failImport('source_changed', latest)

        return { status: 'unavailable', operationId: operationIdValue, providerCalls }
      }

      const totalRemaining = page.success.total - initialCursor

      if (
        page.success.sourceKey !== intent.success.sourceKey ||
        page.success.offset !== 0 ||
        page.success.total < 0 ||
        page.success.total < initialCursor ||
        totalRemaining < 0 ||
        totalRemaining > intent.success.itemLimit ||
        page.success.snapshotVersion.length === 0 ||
        page.success.snapshotVersion.includes('\u0000')
      )
        return yield* failImport('source_changed', latest)

      const persisted = yield* status
        .persistProviderSnapshot({
          ...workerInput(),
          expectedRevision: latest.revision,
          snapshotVersion: page.success.snapshotVersion,
          total: totalRemaining,
          cursorPosition: initialCursor,
        })
        .pipe(Effect.result)

      if (Result.isFailure(persisted))
        return failureResult(operationIdValue, persisted.failure, providerCalls)

      const reloaded = yield* root(operationIdValue).pipe(Effect.result)

      if (Result.isFailure(reloaded))
        return failureResult(operationIdValue, reloaded.failure, providerCalls)
      latest = reloaded.success
    }

    if (latest.importedTotal === null)
      return { status: 'conflict', operationId: operationIdValue, providerCalls }

    const absoluteTotal = initialCursor + latest.importedTotal

    let cursor = latest.providerCursorPosition ?? initialCursor

    while (cursor < absoluteTotal) {
      if (latest.providerSnapshotVersion === null)
        return { status: 'unavailable', operationId: operationIdValue, providerCalls }

      if (!latest.playlistId || latest.playlistRevision === null)
        return { status: 'conflict', operationId: operationIdValue, providerCalls }

      if (!consumeProviderCall())
        return {
          status: 'in_progress',
          operationId: operationIdValue,
          processed: latest.importedProcessed,
          total: latest.importedTotal,
          cursorPosition: cursor,
          providerSnapshotVersion: latest.providerSnapshotVersion,
          providerCalls,
        }

      const page = yield* dependencies.snapshots
        .playlistPage({
          sourceKey: intent.success.sourceKey,
          offset: cursor,
          limit: Math.min(intent.success.pageLimit, absoluteTotal - cursor),
          expectedSnapshotVersion: latest.providerSnapshotVersion,
        })
        .pipe(Effect.result)

      if (Result.isFailure(page)) {
        if (page.failure.reason === 'changed' || page.failure.reason === 'invalid_input')
          return yield* failImport('source_changed', latest)

        return { status: 'unavailable', operationId: operationIdValue, providerCalls }
      }

      if (
        page.success.sourceKey !== intent.success.sourceKey ||
        page.success.offset !== cursor ||
        page.success.snapshotVersion !== latest.providerSnapshotVersion ||
        page.success.total !== absoluteTotal
      )
        return yield* failImport('source_changed', latest)

      if (page.success.items.length === 0) return yield* failImport('source_changed', latest)

      let interrupted = false

      for (const entry of page.success.items) {
        if (entry.position !== cursor) return yield* failImport('source_changed', latest)

        const itemIndexValue = cursor - initialCursor

        if (itemIndexValue < 0 || itemIndexValue >= intent.success.itemLimit)
          return yield* failImport('source_changed', latest)

        if (latest.importedProcessed !== itemIndexValue)
          return yield* failImport('source_changed', latest)

        if (entry.kind === 'unavailable') {
          const recorded = yield* status
            .recordUnavailableEntry({
              ...workerInput(),
              expectedRevision: latest.revision,
              expectedProcessed: latest.importedProcessed,
              expectedFailed: latest.importFailed,
              expectedCursorPosition: cursor,
              processed: latest.importedProcessed + 1,
              failed: latest.importFailed + 1,
              cursorPosition: cursor + 1,
            })
            .pipe(Effect.result)

          if (Result.isFailure(recorded))
            return failureResult(operationIdValue, recorded.failure, providerCalls)

          const reloaded = yield* root(operationIdValue).pipe(Effect.result)

          if (Result.isFailure(reloaded))
            return failureResult(operationIdValue, reloaded.failure, providerCalls)
          latest = reloaded.success
          cursor = latest.providerCursorPosition ?? cursor + 1
          continue
        }

        if (!consumeProviderCall()) {
          interrupted = true
          break
        }

        const existing = yield* Effect.tryPromise({
          try: () =>
            db.get(sql`SELECT item_index AS itemIndex,intent_hash AS intentHash,
                child_request_id AS childRequestId,source_key AS sourceKey,mode,
                target_entity_id AS targetEntityId,target_revision AS targetRevision,
                overwrite_fields AS overwriteFields,state
              FROM playlist_import_item_intents
              WHERE operation_id=${operationIdValue} AND item_index=${itemIndexValue}`),
          catch: adoUnavailable,
        }).pipe(Effect.result)

        if (Result.isFailure(existing))
          return failureResult(operationIdValue, existing.failure, providerCalls)

        let item: typeof PlaylistItemIntentItem.Type
        let childRequestId: string

        if (existing.success !== undefined) {
          const decoded = yield* Schema.decodeUnknownEffect(itemRow)(existing.success).pipe(
            Effect.result,
          )

          if (
            Result.isFailure(decoded) ||
            decoded.success.state !== 'pending' ||
            decoded.success.sourceKey !== entry.sourceKey ||
            decoded.success.mode !== 'import' ||
            decoded.success.targetEntityId !== null ||
            decoded.success.targetRevision !== null ||
            decoded.success.overwriteFields.length !== 0
          )
            return yield* failImport('source_changed', latest)
          item = decoded.success
          childRequestId = decoded.success.childRequestId
        } else {
          childRequestId = crypto.randomUUID()

          const intentHash = yield* Effect.promise(() =>
            digest(
              canonicalJson([operationIdValue, String(itemIndexValue), entry.sourceKey, 'import']),
            ),
          )

          const pending = playlistImportItemIntentPendingStatement({
            prepare,
            authority: authority.success,
            worker,
            item: {
              itemIndex: itemIndexValue,
              intentHash,
              childRequestId,
              sourceKey: entry.sourceKey,
              mode: 'import',
              targetEntityId: null,
              targetRevision: null,
              overwriteFields: [],
            },
          })

          const pendingInserted = yield* Effect.tryPromise({
            try: () => dependencies.database.batch([pending]),
            catch: adoUnavailable,
          }).pipe(Effect.result)

          if (Result.isFailure(pendingInserted))
            return failureResult(operationIdValue, pendingInserted.failure, providerCalls)

          const created = yield* Effect.tryPromise({
            try: () =>
              db.get(sql`SELECT item_index AS itemIndex,intent_hash AS intentHash,
                  child_request_id AS childRequestId,source_key AS sourceKey,mode,
                  target_entity_id AS targetEntityId,target_revision AS targetRevision,
                  overwrite_fields AS overwriteFields,state
                FROM playlist_import_item_intents
                WHERE operation_id=${operationIdValue} AND item_index=${itemIndexValue}`),
            catch: adoUnavailable,
          }).pipe(Effect.result)

          if (Result.isFailure(created) || created.success === undefined)
            return failureResult(operationIdValue, adoUnavailable(), providerCalls)

          const decodedCreated = yield* Schema.decodeUnknownEffect(itemRow)(created.success).pipe(
            Effect.result,
          )

          if (
            Result.isFailure(decodedCreated) ||
            decodedCreated.success.state !== 'pending' ||
            decodedCreated.success.intentHash !== intentHash ||
            decodedCreated.success.childRequestId !== childRequestId ||
            decodedCreated.success.sourceKey !== entry.sourceKey
          )
            return yield* failImport('source_changed', latest)
          item = decodedCreated.success
        }

        const itemNormalized = {
          operationId: operationIdValue,
          itemIndex: itemIndexValue,
          intentHash: item.intentHash,
          childRequestId,
          sourceKey: item.sourceKey,
          mode: 'import',
          targetEntityId: null,
          targetRevision: null,
          overwriteFields: [],
        } satisfies JsonValue

        const latestStatus = latest
        const latestCursor = cursor
        const latestPlaylistId = latest.playlistId
        const latestPlaylistRevision = latest.playlistRevision

        if (
          latestPlaylistId === null ||
          latestPlaylistRevision === null ||
          latestStatus.importedTotal === null ||
          latestStatus.providerSnapshotVersion === null
        )
          return { status: 'conflict', operationId: operationIdValue, providerCalls }

        const expectedTotal = latestStatus.importedTotal
        const expectedVersion = latestStatus.providerSnapshotVersion

        const key = {
          actorId: authority.success.actorId,
          clientId: authority.success.clientId,
          resource: authority.success.resource,
          operation: 'playlist_spotify_track_import',
          requestId: childRequestId,
        }

        const trackCommand: GuardedSpotifyImportInput = {
          key,
          checkpoint: authority.success.checkpoint,
          sourceKey: entry.sourceKey,
          entityType: 'track',
          artworkDelivery: 'preserve',
          coupled: {
            normalizedInput: itemNormalized,
            authorize: async (current: CommandCheckpoint, outcome?: OperationOutcome) => {
              try {
                const row = await db.get(sql`SELECT 1 FROM playlist_import_statuses s
                  JOIN playlist_import_item_intents i
                    ON i.operation_id=s.operation_id AND i.item_index=${itemIndexValue}
                  WHERE s.operation_id=${operationIdValue}
                    AND s.actor_id=${current.actorId}
                    AND s.client_id=${current.clientId}
                    AND s.resource=${current.resource}
                    AND s.phase IN ('importing','enrichment_pending','completed')
                    AND (${current.liveGuard})
                    AND i.intent_hash=${item.intentHash}
                    AND i.child_request_id=${childRequestId}
                    AND i.source_key=${item.sourceKey}
                    AND i.mode='import'
                    AND i.target_entity_id IS NULL AND i.target_revision IS NULL
                    AND i.overwrite_fields='[]'
                    AND ${outcome ? sql`i.state='completed' AND i.child_attempt_id IS NOT NULL` : sql`i.state IN ('pending','completed')`}`)

                return Boolean(row)
              } catch {
                throw new Error('Playlist import authorization unavailable')
              }
            },
            build: ({ ctx, fence, entityId }) => {
              const child = { fence, attemptId: ctx.attemptId }

              const pendingAssertion = playlistImportItemIntentPendingAssertion({
                authority: authority.success,
                worker,
                item,
                child,
              })

              const membership = playlistImportCoupledMembershipPlan({
                prepare: ctx.prepare,
                authority: authority.success,
                worker,
                child,
                membership: {
                  playlistId: latestPlaylistId,
                  expectedPlaylistRevision: latestPlaylistRevision,
                  trackId: entityId,
                  position: itemIndexValue,
                },
              })

              const progress = playlistImportCoupledImportProgressPlan({
                prepare: ctx.prepare,
                authority: authority.success,
                worker,
                child,
                status: {
                  operationId: operationIdValue,
                  expectedRevision: latestStatus.revision,
                  playlistId: latestPlaylistId,
                  playlistRevision: latestPlaylistRevision,
                  importedProcessed: latestStatus.importedProcessed,
                  importFailed: latestStatus.importFailed,
                  importedTotal: expectedTotal,
                  providerSnapshotVersion: expectedVersion,
                  providerCursorPosition: latestCursor,
                },
                progress: {
                  processed: latestStatus.importedProcessed + 1,
                  failed: latestStatus.importFailed,
                  cursorPosition: latestCursor + 1,
                  playlistRevision: latestPlaylistRevision + 1,
                },
              })

              const outcome = { state: 'completed' as const, entityId }

              const outcomeStatement = playlistImportItemIntentOutcomeStatement({
                prepare: ctx.prepare,
                authority: authority.success,
                worker,
                item,
                outcome,
                child,
              })

              const outcomeAssertion = playlistImportItemIntentOutcomeAssertion({
                authority: authority.success,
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
                assertApplied: sql`(${membership.assertApplied}) AND (${progress.assertApplied}) AND (${outcomeAssertion})`,
                result: {
                  itemIndex: itemIndexValue,
                  entityId,
                  processed: latestStatus.importedProcessed + 1,
                  cursorPosition: latestCursor + 1,
                  playlistRevision: latestPlaylistRevision + 1,
                },
              }
            },
          },
        }

        const importedTrack = yield* guardedImport(trackCommand).pipe(Effect.result)

        if (Result.isFailure(importedTrack))
          return failureResult(operationIdValue, importedTrack.failure, providerCalls)

        if (
          importedTrack.success.status !== 'applied' &&
          importedTrack.success.status !== 'replayed'
        )
          return yield* Match.value(importedTrack.success.status).pipe(
            Match.when('access_denied', () =>
              Effect.succeed({
                status: 'access_denied' as const,
                operationId: operationIdValue,
                providerCalls,
              }),
            ),
            Match.when('unavailable', () =>
              Effect.succeed({
                status: 'unavailable' as const,
                operationId: operationIdValue,
                providerCalls,
              }),
            ),
            Match.when('conflict', () => failImport('target_changed', latest)),
            Match.when('expired', () => failImport('source_changed', latest)),
            Match.when('invalid_input', () => failImport('source_changed', latest)),
            Match.when('not_found', () => failImport('source_changed', latest)),
            Match.exhaustive,
          )

        const trackReceipt = yield* Schema.decodeUnknownEffect(importReceipt)(
          importedTrack.success.outcome.result,
        ).pipe(Effect.result)

        if (
          Result.isFailure(trackReceipt) ||
          trackReceipt.success.entityType !== 'track' ||
          trackReceipt.success.sourceKey !== entry.sourceKey
        )
          return { status: 'unavailable', operationId: operationIdValue, providerCalls }

        const reloaded = yield* root(operationIdValue).pipe(Effect.result)

        if (Result.isFailure(reloaded))
          return failureResult(operationIdValue, reloaded.failure, providerCalls)
        latest = reloaded.success
        cursor = latest.providerCursorPosition ?? cursor + 1
      }

      if (interrupted)
        return {
          status: 'in_progress',
          operationId: operationIdValue,
          processed: latest.importedProcessed,
          total: latest.importedTotal,
          cursorPosition: latest.providerCursorPosition,
          providerSnapshotVersion: latest.providerSnapshotVersion,
          providerCalls,
        }
    }

    if (latest.importFailed > 0) return yield* failImport('source_changed', latest)

    if (!latest.playlistId || latest.playlistRevision === null)
      return { status: 'conflict', operationId: operationIdValue, providerCalls }

    const queued = yield* status
      .enqueueEnrichment({
        ...workerInput(),
        expectedRevision: latest.revision,
        playlistId: latest.playlistId,
        playlistRevision: latest.playlistRevision,
      })
      .pipe(Effect.result)

    if (Result.isFailure(queued))
      return failureResult(operationIdValue, queued.failure, providerCalls)

    return {
      status: 'completed',
      operationId: operationIdValue,
      phase: 'enrichment_pending',
      processed: latest.importedProcessed + 0,
      total: latest.importedTotal,
      cursorPosition: latest.providerCursorPosition,
      providerSnapshotVersion: latest.providerSnapshotVersion,
      providerCalls,
    }
  })
}
