import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Option, Result, Schema } from 'effect'

import { Database, makeDatabaseClient } from '@/db/layer'
import type { CommandAuthority, CommandCheckpoint } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'
import { canonicalJson, digest, prepareOperationStatement } from '@/mcp/operations/persistence'
import type {
  JsonValue,
  OperationContext,
  OperationKey,
  OperationOutcome,
  OperationResult,
} from '@/mcp/operations/store'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'

import { readPlaylistAcceptedIntent } from './accepted-intent'
import { playlistImportCoupledProgressPlan } from './coupled-statements'
import {
  PlaylistItemIntentItem,
  playlistImportItemIntentOutcomeAssertion,
  playlistImportItemIntentOutcomeStatement,
  playlistImportItemIntentPendingAssertion,
  playlistImportItemIntentPendingStatement,
  PLAYLIST_ENRICHMENT_ITEM_OFFSET,
  type PlaylistItemFailureCode,
} from './item-intents'
import type { PlaylistImportOrchestrationResult } from './provider-orchestrator'
import { resolvePlaylistWorkerImportStatus } from './service'
import { resolvePlaylistWorkerAuthority } from './worker-authority'

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const uuid = Schema.String.check(Schema.isUUID(4))

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const identifier = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const sourceKeySchema = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.isPattern(
    /^(?:url:sha256:[a-f0-9]{64}|spotify:(?:artist|album|track|playlist):[A-Za-z0-9]{1,256}|deezer:(?:artist|album|track|playlist):[0-9]{1,256}|youtube:(?:video|playlist):[A-Za-z0-9_-]{1,256})$/,
  ),
)

export type PlaylistTrackEnrichmentCoupled = {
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

/** Minimal guarded canonical seam the playlist worker requires.
 * It wraps the authoritative entity-operations `refresh(...,'enrich')` behavior:
 * shared MusicLinkScraperService.discoverCrossPlatformLinks, uniqueLinks/
 * parseDiscoveredSources, guarded source ownership claims, canonical link/alias
 * persistence, preserve-canonical metadata and staged best-effort artwork under
 * one receipt/fence.
 */
export type PlaylistTrackEnrichmentInput = {
  readonly key: OperationKey
  readonly checkpoint: CommandAuthority['Service']['checkpoint']
  readonly trackId: string
  readonly expectedRevision: number
  readonly sourceKey: string
  readonly artworkDelivery: 'preserve' | 'best_effort'
  readonly coupled: PlaylistTrackEnrichmentCoupled
}

export type PlaylistTrackEnrichment = (
  input: PlaylistTrackEnrichmentInput,
) => Effect.Effect<OperationResult>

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
  enrichmentProcessed: count,
  enrichmentFailed: count,
  enrichmentTotal: Schema.NullOr(count),
  importedTotal: Schema.NullOr(count),
  importedProcessed: count,
  importFailed: count,
  cursorPosition: Schema.NullOr(count),
  cursorTrackId: Schema.NullOr(uuid),
})

const playlistRow = Schema.Struct({ revision: count })

const memberRow = Schema.Struct({
  trackId: identifier,
  trackRevision: count,
  spotifyUrl: Schema.NullOr(Schema.String),
})

const memberRows = Schema.Array(memberRow).check(Schema.isMaxLength(501))

const existingItemRow = Schema.Struct({
  ...PlaylistItemIntentItem.fields,
  overwriteFields: Schema.fromJsonString(PlaylistItemIntentItem.fields.overwriteFields),
  state: Schema.Literals(['pending', 'completed', 'failed']),
  childAttemptId: Schema.NullOr(uuid),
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

const failureCodeFor = (
  status: Exclude<OperationResult['status'], 'applied' | 'replayed' | 'access_denied'>,
): PlaylistItemFailureCode =>
  Match.value(status).pipe(
    Match.when('not_found', () => 'source_changed' as const),
    Match.when('invalid_input', () => 'source_changed' as const),
    Match.when('conflict', () => 'target_changed' as const),
    Match.when('expired', () => 'provider_unavailable' as const),
    Match.when('unavailable', () => 'provider_unavailable' as const),
    Match.exhaustive,
  )

const resultFailure = (
  operationIdValue: string,
  status: McpToolError['code'],
  providerCalls: number,
): PlaylistImportOrchestrationResult => ({
  status: Match.value(status).pipe(
    Match.when('access_denied', () => 'access_denied' as const),
    Match.when('conflict', () => 'conflict' as const),
    Match.when('invalid_input', () => 'invalid_input' as const),
    Match.when('not_found', () => 'failed' as const),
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
  providerCalls,
})

export const resolvePlaylistEnrichmentOrchestrator = (dependencies: {
  readonly database: D1Database
  readonly now: () => number
  readonly enrichTrack: PlaylistTrackEnrichment
}) => {
  const db = makeDatabaseClient(dependencies.database)
  const store = createMcpOperationStore(dependencies.database)

  const rootUnavailable = () =>
    new McpToolError({ code: 'unavailable', message: 'Playlist enrichment status unavailable.' })

  const root = Effect.fn('playlist.enrichmentRoot')(function* (operationIdValue: string) {
    const row = yield* Effect.tryPromise({
      try: () =>
        db.get(sql`SELECT operation_id AS operationId,phase,revision,attempt_id AS attemptId,
            generation,lease_until AS leaseUntil,
            CASE WHEN lease_until > CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
              THEN 1 ELSE 0 END AS leaseActive,
            playlist_id AS playlistId,playlist_revision AS playlistRevision,
            enrichment_processed AS enrichmentProcessed,
            enrichment_failed AS enrichmentFailed,enrichment_total AS enrichmentTotal,
            imported_total AS importedTotal,imported_processed AS importedProcessed,
            import_failed AS importFailed,cursor_position AS cursorPosition,
            cursor_track_id AS cursorTrackId
          FROM playlist_import_statuses WHERE operation_id=${operationIdValue}`),
      catch: rootUnavailable,
    })

    if (row === undefined) return Option.none<typeof rootStatusRow.Type>()

    const decoded = yield* Schema.decodeUnknownEffect(rootStatusRow)(row).pipe(
      Effect.mapError(rootUnavailable),
    )

    return Option.some(decoded)
  })

  return Effect.fn('playlist.enrichmentOrchestrator')(function* (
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
    const maxProviderCalls = parsed.success.maxProviderCalls ?? 8
    let providerCalls = 0

    const intent = yield* readPlaylistAcceptedIntent({ operationId: operationIdValue }).pipe(
      Effect.provideService(Database, db),
      Effect.result,
    )

    if (Result.isFailure(intent)) return resultFailure(operationIdValue, intent.failure.code, 0)

    const authority = yield* resolvePlaylistWorkerAuthority({
      operationId: operationIdValue,
    }).pipe(Effect.provideService(Database, db), Effect.result)

    if (Result.isFailure(authority))
      return resultFailure(operationIdValue, 'access_denied', providerCalls)

    const live = yield* authority.success.checkpoint(providerScopes).pipe(Effect.result)

    if (Result.isFailure(live))
      return resultFailure(operationIdValue, live.failure.code, providerCalls)

    const lifecycle = yield* resolvePlaylistWorkerImportStatus({
      operationId: operationIdValue,
    }).pipe(Effect.provideService(Database, db), Effect.result)

    if (Result.isFailure(lifecycle))
      return resultFailure(operationIdValue, 'unavailable', providerCalls)

    const status = lifecycle.success
    const currentResult = yield* root(operationIdValue).pipe(Effect.result)

    if (Result.isFailure(currentResult))
      return resultFailure(operationIdValue, currentResult.failure.code, providerCalls)

    if (Option.isNone(currentResult.success))
      return resultFailure(operationIdValue, 'unavailable', providerCalls)

    let current = currentResult.success.value

    const terminalPhase = (phase: string) => ({
      status: 'completed' as const,
      operationId: operationIdValue,
      phase,
      processed: current.enrichmentProcessed,
      total: current.enrichmentTotal,
      providerCalls,
    })

    const phaseResult = Match.value(current.phase).pipe(
      Match.when('enrichment_pending', () => undefined),
      Match.when('enriching', () => undefined),
      Match.when('importing', () => resultFailure(operationIdValue, 'conflict', providerCalls)),
      Match.when('completed', () => terminalPhase(current.phase)),
      Match.when('partial', () => terminalPhase(current.phase)),
      Match.when('failed', () => terminalPhase(current.phase)),
      Match.when('interrupted', () => terminalPhase(current.phase)),
      Match.when('retired', () => terminalPhase(current.phase)),
      Match.exhaustive,
    )

    if (phaseResult !== undefined) return phaseResult

    if (current.phase === 'enrichment_pending' || current.leaseActive !== 1 || !current.attemptId) {
      const attemptId = crypto.randomUUID()

      const acquired = yield* status
        .acquireEnrichment({
          operationId: operationIdValue,
          expectedRevision: current.revision,
          attemptId,
        })
        .pipe(Effect.result)

      if (Result.isFailure(acquired))
        return resultFailure(operationIdValue, acquired.failure.code, providerCalls)

      const refreshedResult = yield* root(operationIdValue).pipe(Effect.result)

      if (Result.isFailure(refreshedResult))
        return resultFailure(operationIdValue, refreshedResult.failure.code, providerCalls)

      if (Option.isNone(refreshedResult.success))
        return resultFailure(operationIdValue, 'unavailable', providerCalls)

      current = refreshedResult.success.value
    }

    if (current.phase !== 'enriching' || !current.attemptId || current.leaseActive !== 1)
      return resultFailure(operationIdValue, 'conflict', providerCalls)

    const worker = {
      attemptId: current.attemptId,
      generation: current.generation,
      phase: 'enriching' as const,
    }

    const workerInput = () => ({
      operationId: operationIdValue,
      attemptId: worker.attemptId,
      generation: worker.generation,
      phase: worker.phase,
    })

    const failEnrichment = Effect.fn('playlist.enrichmentFail')(function* (
      failureCode: PlaylistItemFailureCode,
      latest: typeof current,
    ): Effect.fn.Return<PlaylistImportOrchestrationResult> {
      const failed = yield* status
        .failEnrichment({
          ...workerInput(),
          expectedRevision: latest.revision,
          failureCode,
        })
        .pipe(Effect.result)

      if (Result.isFailure(failed))
        return resultFailure(operationIdValue, failed.failure.code, providerCalls)

      return {
        status: 'failed' as const,
        operationId: operationIdValue,
        failureCode,
        processed: latest.enrichmentProcessed,
        total: latest.enrichmentTotal,
        providerCalls,
      }
    })

    const playlistId = current.playlistId
    const playlistRevision = current.playlistRevision

    if (playlistId === null || playlistRevision === null)
      return yield* failEnrichment('target_changed', current)

    const playlistObserved = yield* Effect.tryPromise({
      try: () => db.get(sql`SELECT revision FROM music_playlists WHERE id=${playlistId}`),
      catch: () => undefined,
    }).pipe(Effect.catch(() => Effect.succeed(undefined)))

    const playlistDecoded =
      playlistObserved === undefined
        ? Option.none<typeof playlistRow.Type>()
        : Schema.decodeUnknownOption(playlistRow)(playlistObserved)

    if (Option.isNone(playlistDecoded) || playlistDecoded.value.revision !== playlistRevision)
      return yield* failEnrichment('target_changed', current)

    const rawMembers = yield* Effect.tryPromise({
      try: () =>
        db.all(sql`SELECT t.id AS trackId,t.revision AS trackRevision,
            l.url AS spotifyUrl
          FROM music_playlist_tracks pt
          JOIN music_tracks t ON t.id=pt.trackId
          LEFT JOIN music_entity_links l
            ON l.entity_type='track' AND l.entityId=t.id AND l.platform='spotify'
          WHERE pt.playlistId=${playlistId}
          ORDER BY pt.position,pt.trackId LIMIT 501`),
      catch: () => undefined,
    }).pipe(Effect.catch(() => Effect.succeed(undefined)))

    if (rawMembers === undefined)
      return resultFailure(operationIdValue, 'unavailable', providerCalls)

    const members = yield* Schema.decodeUnknownEffect(memberRows)(rawMembers).pipe(Effect.result)

    if (Result.isFailure(members))
      return resultFailure(operationIdValue, 'unavailable', providerCalls)

    if (members.success.length > 500) return yield* failEnrichment('target_changed', current)

    const targets: Array<{
      readonly trackId: string
      readonly trackRevision: number
      readonly sourceKey: string
    }> = []

    for (const member of members.success) {
      if (member.spotifyUrl === null) continue
      const parsed = yield* parseMusicSource(member.spotifyUrl, 'track').pipe(Effect.result)

      if (Result.isFailure(parsed) || parsed.success.platform !== 'spotify') continue

      targets.push({
        trackId: member.trackId,
        trackRevision: member.trackRevision,
        sourceKey: parsed.success.sourceKey,
      })
    }

    if (current.enrichmentTotal === null) {
      const pinned = yield* status
        .recordEnrichmentProgress({
          ...workerInput(),
          expectedRevision: current.revision,
          processed: current.enrichmentProcessed,
          failed: current.enrichmentFailed,
          total: targets.length,
          cursorPosition: current.cursorPosition,
          cursorTrackId: current.cursorTrackId,
        })
        .pipe(Effect.result)

      if (Result.isFailure(pinned))
        return resultFailure(operationIdValue, pinned.failure.code, providerCalls)

      current = {
        ...current,
        revision: pinned.success.revision,
        enrichmentTotal: targets.length,
      }
    } else if (current.enrichmentTotal !== targets.length) {
      return yield* failEnrichment('source_changed', current)
    }

    if (current.enrichmentProcessed > targets.length)
      return yield* failEnrichment('source_changed', current)

    let firstFailureCode: PlaylistItemFailureCode | null = null
    let latest = current

    const complete = Effect.fn('playlist.enrichmentComplete')(function* () {
      if (latest.enrichmentProcessed !== targets.length)
        return {
          status: 'in_progress' as const,
          operationId: operationIdValue,
          phase: 'enriching',
          processed: latest.enrichmentProcessed,
          failed: latest.enrichmentFailed,
          total: targets.length,
          cursorPosition: latest.cursorPosition,
          providerCalls,
        }

      const outcome = latest.enrichmentFailed > 0 ? 'partial' : 'completed'

      const completed = yield* status
        .completeEnrichment({
          ...workerInput(),
          expectedRevision: latest.revision,
          outcome,
          failureCode: outcome === 'partial' ? (firstFailureCode ?? 'provider_unavailable') : null,
        })
        .pipe(Effect.result)

      if (Result.isFailure(completed))
        return resultFailure(operationIdValue, completed.failure.code, providerCalls)

      return {
        status: 'completed' as const,
        operationId: operationIdValue,
        phase: completed.success.phase,
        processed: latest.enrichmentProcessed,
        failed: latest.enrichmentFailed,
        total: targets.length,
        cursorPosition: latest.cursorPosition,
        providerCalls,
      }
    })

    const commitFailureItem = Effect.fn('playlist.enrichmentCommitFailure')(function* (input: {
      readonly intentHash: string
      readonly item: typeof PlaylistItemIntentItem.Type
      readonly target: (typeof targets)[number]
      readonly latest: typeof latest
      readonly failureCode: PlaylistItemFailureCode
      readonly cursorIndex: number
    }) {
      const failureRequestId = yield* Effect.promise(() =>
        staleRequestId(input.item.childRequestId, 'failure'),
      )

      const failureKey: OperationKey = {
        actorId: authority.success.actorId,
        clientId: authority.success.clientId,
        resource: authority.success.resource,
        operation: 'playlist_spotify_track_enrich_failure',
        requestId: failureRequestId,
      }

      const services = yield* Effect.context()
      const runPromise = Effect.runPromiseWith(services)

      const authorize = async (outcome?: OperationOutcome) => {
        const current = await runPromise(
          authority.success.checkpoint(providerScopes).pipe(Effect.result),
        )

        if (Result.isFailure(current)) {
          if (current.failure.code === 'access_denied') return false

          throw new Error('Playlist enrichment authority unavailable')
        }

        if (
          current.success.actorId !== authority.success.actorId ||
          current.success.clientId !== authority.success.clientId ||
          current.success.resource !== authority.success.resource
        )
          return false

        try {
          const itemGuard = outcome
            ? sql`i.state='failed' AND i.child_attempt_id IS NOT NULL`
            : sql`i.state IN ('pending','failed')`

          const row = await db.get(sql`SELECT 1 FROM playlist_import_statuses s
            JOIN playlist_import_item_intents i
              ON i.operation_id=s.operation_id AND i.item_index=${input.item.itemIndex}
            WHERE s.operation_id=${operationIdValue}
              AND s.actor_id=${current.success.actorId} AND s.client_id=${current.success.clientId}
              AND s.resource=${current.success.resource}
              AND s.phase IN ('enriching','completed','partial')
              AND (${current.success.liveGuard})
              AND i.intent_hash=${input.item.intentHash}
              AND i.child_request_id=${input.item.childRequestId}
              AND i.source_key=${input.item.sourceKey} AND i.mode=${input.item.mode}
              AND i.target_entity_id=${input.item.targetEntityId}
              AND i.target_revision=${input.item.targetRevision}
              AND i.overwrite_fields='[]' AND ${itemGuard}`)

          return Boolean(row)
        } catch {
          throw new Error('Playlist enrichment authorization unavailable')
        }
      }

      return yield* Effect.tryPromise({
        try: () =>
          store.execute({
            key: failureKey,
            normalizedInput: {
              operationId: operationIdValue,
              itemIndex: input.item.itemIndex,
              intentHash: input.item.intentHash,
              childRequestId: input.item.childRequestId,
              sourceKey: input.item.sourceKey,
              mode: 'enrich',
              targetEntityId: input.item.targetEntityId,
              targetRevision: input.item.targetRevision,
              overwriteFields: [],
            },
            now: dependencies.now(),
            authorize,
            build: (ctx) => {
              const child = { fence: ctx.fence, attemptId: ctx.attemptId }

              const pendingAssertion = playlistImportItemIntentPendingAssertion({
                authority: authority.success,
                worker,
                item: input.item,
                child,
              })

              const progress = playlistImportCoupledProgressPlan({
                prepare: ctx.prepare,
                authority: authority.success,
                worker,
                child,
                status: {
                  operationId: operationIdValue,
                  expectedRevision: input.latest.revision,
                  playlistId,
                  playlistRevision,
                  enrichmentProcessed: input.latest.enrichmentProcessed,
                  enrichmentFailed: input.latest.enrichmentFailed,
                  enrichmentTotal: input.latest.enrichmentTotal,
                  cursorPosition: input.latest.cursorPosition,
                  cursorTrackId: input.latest.cursorTrackId,
                },
                progress: {
                  processed: input.latest.enrichmentProcessed + 1,
                  failed: input.latest.enrichmentFailed + 1,
                  total: input.latest.enrichmentTotal ?? targets.length,
                  cursorPosition: input.cursorIndex,
                  cursorTrackId: input.target.trackId,
                  playlistRevision,
                },
              })

              const outcome = { state: 'failed' as const, failureCode: input.failureCode }

              const outcomeStatement = playlistImportItemIntentOutcomeStatement({
                prepare: ctx.prepare,
                authority: authority.success,
                worker,
                item: input.item,
                outcome,
                child,
              })

              const outcomeAssertion = playlistImportItemIntentOutcomeAssertion({
                authority: authority.success,
                worker,
                item: input.item,
                outcome,
                child,
              })

              return {
                statements: [
                  ctx.assert(pendingAssertion),
                  progress.statements[0],
                  outcomeStatement,
                ],
                assertApplied: sql`(${progress.assertApplied}) AND (${outcomeAssertion})`,
                outcome: {
                  result: {
                    itemIndex: input.item.itemIndex,
                    state: 'failed',
                    failureCode: input.failureCode,
                  },
                  revision: input.latest.revision + 1,
                  access: { entityType: 'track', entityId: input.target.trackId },
                },
              }
            },
          }),
        catch: () => ({ status: 'unavailable' }) as const,
      }).pipe(Effect.catch(() => Effect.succeed({ status: 'unavailable' } as const)))
    })

    if (latest.enrichmentProcessed === targets.length) return yield* complete()

    for (
      let itemIndex = latest.enrichmentProcessed;
      itemIndex < targets.length && providerCalls < maxProviderCalls;
      itemIndex += 1
    ) {
      if (latest.enrichmentProcessed !== itemIndex)
        return yield* failEnrichment('status_unavailable', latest)

      const target = targets[itemIndex]

      if (!target) return yield* failEnrichment('target_changed', latest)

      const parsedSourceKey = Schema.decodeUnknownOption(sourceKeySchema)(target.sourceKey)

      if (Option.isNone(parsedSourceKey)) return yield* failEnrichment('source_changed', latest)

      const sourceKey = parsedSourceKey.value
      const storedItemIndex = itemIndex + PLAYLIST_ENRICHMENT_ITEM_OFFSET

      const intentHash = yield* Effect.promise(() =>
        digest(
          canonicalJson([
            operationIdValue,
            String(itemIndex),
            sourceKey,
            'enrich',
            target.trackId,
            String(target.trackRevision),
            '[]',
          ]),
        ),
      )

      const childRequestId = yield* Effect.promise(() =>
        staleRequestId(
          operationIdValue,
          String(itemIndex),
          sourceKey,
          'enrich',
          target.trackId,
          String(target.trackRevision),
        ),
      )

      const item = {
        itemIndex: storedItemIndex,
        intentHash,
        childRequestId,
        sourceKey,
        mode: 'enrich' as const,
        targetEntityId: target.trackId,
        targetRevision: target.trackRevision,
        overwriteFields: [] satisfies ReadonlyArray<'title'>,
      }

      const existingRaw = yield* Effect.tryPromise({
        try: () =>
          db.get(sql`SELECT item_index AS itemIndex,intent_hash AS intentHash,
              child_request_id AS childRequestId,source_key AS sourceKey,mode,
              target_entity_id AS targetEntityId,target_revision AS targetRevision,
              overwrite_fields AS overwriteFields,state,child_attempt_id AS childAttemptId
            FROM playlist_import_item_intents
            WHERE operation_id=${operationIdValue} AND item_index=${storedItemIndex}`),
        catch: () => undefined,
      }).pipe(Effect.catch(() => Effect.succeed(undefined)))

      const existing =
        existingRaw === undefined
          ? Option.none<typeof existingItemRow.Type>()
          : Schema.decodeUnknownOption(existingItemRow)(existingRaw)

      if (Option.isSome(existing)) {
        const value = existing.value

        if (
          value.intentHash !== item.intentHash ||
          value.childRequestId !== item.childRequestId ||
          value.sourceKey !== item.sourceKey ||
          value.mode !== item.mode ||
          value.targetEntityId !== item.targetEntityId ||
          value.targetRevision !== item.targetRevision ||
          JSON.stringify(value.overwriteFields) !== '[]' ||
          value.state !== 'pending' ||
          value.childAttemptId !== null
        )
          return yield* failEnrichment(
            value.state === 'pending' && value.childAttemptId === null
              ? 'source_changed'
              : 'status_unavailable',
            latest,
          )
      } else {
        const pending = playlistImportItemIntentPendingStatement({
          prepare: (statement) => prepareOperationStatement(dependencies.database, statement),
          authority: authority.success,
          worker,
          item,
        })

        const inserted = yield* Effect.tryPromise({
          try: () => dependencies.database.batch([pending]),
          catch: () => false,
        }).pipe(Effect.result)

        if (Result.isFailure(inserted))
          return resultFailure(operationIdValue, 'unavailable', providerCalls)
      }

      const fresh = yield* authority.success.checkpoint(providerScopes).pipe(Effect.result)

      if (Result.isFailure(fresh))
        return resultFailure(operationIdValue, fresh.failure.code, providerCalls)

      const normalizedItem = {
        operationId: operationIdValue,
        itemIndex: storedItemIndex,
        intentHash: item.intentHash,
        childRequestId: item.childRequestId,
        sourceKey: item.sourceKey,
        mode: 'enrich',
        targetEntityId: item.targetEntityId,
        targetRevision: item.targetRevision,
        overwriteFields: [] satisfies ReadonlyArray<'title'>,
      } satisfies JsonValue

      const key: OperationKey = {
        actorId: authority.success.actorId,
        clientId: authority.success.clientId,
        resource: authority.success.resource,
        operation: 'playlist_spotify_track_enrich',
        requestId: item.childRequestId,
      }

      const itemAuthorize = async (checkpoint: CommandCheckpoint, outcome?: OperationOutcome) => {
        try {
          const itemGuard = outcome
            ? sql`i.state='completed' AND i.child_attempt_id IS NOT NULL`
            : sql`i.state IN ('pending','completed')`

          const row = await db.get(sql`SELECT 1 FROM playlist_import_statuses s
            JOIN playlist_import_item_intents i
              ON i.operation_id=s.operation_id AND i.item_index=${storedItemIndex}
            WHERE s.operation_id=${operationIdValue}
              AND s.actor_id=${checkpoint.actorId} AND s.client_id=${checkpoint.clientId}
              AND s.resource=${checkpoint.resource}
              AND s.phase IN ('enriching','completed','partial')
              AND (${checkpoint.liveGuard})
              AND i.intent_hash=${item.intentHash}
              AND i.child_request_id=${item.childRequestId}
              AND i.source_key=${item.sourceKey} AND i.mode=${item.mode}
              AND i.target_entity_id=${item.targetEntityId}
              AND i.target_revision=${item.targetRevision}
              AND i.overwrite_fields='[]' AND ${itemGuard}`)

          return Boolean(row)
        } catch {
          throw new Error('Playlist enrichment authorization unavailable')
        }
      }

      const coupled: PlaylistTrackEnrichmentCoupled = {
        normalizedInput: normalizedItem,
        authorize: itemAuthorize,
        build: ({ ctx, fence }) => {
          const child = { fence, attemptId: ctx.attemptId }

          const pendingAssertion = playlistImportItemIntentPendingAssertion({
            authority: authority.success,
            worker,
            item,
            child,
          })

          const progress = playlistImportCoupledProgressPlan({
            prepare: ctx.prepare,
            authority: authority.success,
            worker,
            child,
            status: {
              operationId: operationIdValue,
              expectedRevision: latest.revision,
              playlistId,
              playlistRevision,
              enrichmentProcessed: latest.enrichmentProcessed,
              enrichmentFailed: latest.enrichmentFailed,
              enrichmentTotal: latest.enrichmentTotal,
              cursorPosition: latest.cursorPosition,
              cursorTrackId: latest.cursorTrackId,
            },
            progress: {
              processed: latest.enrichmentProcessed + 1,
              failed: latest.enrichmentFailed,
              total: latest.enrichmentTotal ?? targets.length,
              cursorPosition: itemIndex,
              cursorTrackId: target.trackId,
              playlistRevision,
            },
          })

          const outcome = { state: 'completed' as const, entityId: target.trackId }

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
            statements: [ctx.assert(pendingAssertion), progress.statements[0], outcomeStatement],
            assertApplied: sql`(${progress.assertApplied}) AND (${outcomeAssertion})`,
            result: {
              itemIndex,
              entityId: target.trackId,
              processed: latest.enrichmentProcessed + 1,
              failed: latest.enrichmentFailed,
              cursorPosition: itemIndex,
              cursorTrackId: target.trackId,
              inventoryTotal: targets.length,
              statusRevision: latest.revision + 1,
            },
          }
        },
      }

      const enriched = yield* dependencies.enrichTrack({
        key,
        checkpoint: authority.success.checkpoint,
        trackId: target.trackId,
        expectedRevision: target.trackRevision,
        sourceKey,
        artworkDelivery: 'best_effort',
        coupled,
      })

      if (enriched.status === 'access_denied')
        return resultFailure(operationIdValue, 'access_denied', providerCalls)

      if (enriched.status !== 'applied' && enriched.status !== 'replayed') {
        const failureCode = failureCodeFor(enriched.status)

        const failed = yield* commitFailureItem({
          intentHash,
          item,
          target,
          latest,
          failureCode,
          cursorIndex: itemIndex,
        })

        if (failed.status !== 'applied' && failed.status !== 'replayed')
          return resultFailure(operationIdValue, failed.status, providerCalls)

        firstFailureCode ??= failureCode
        latest = Object.assign({}, latest, {
          revision: latest.revision + 1,
          enrichmentProcessed: latest.enrichmentProcessed + 1,
          enrichmentFailed: latest.enrichmentFailed + 1,
          cursorPosition: itemIndex,
          cursorTrackId: target.trackId,
        })
        providerCalls += 1
        continue
      }

      latest = Object.assign({}, latest, {
        revision: latest.revision + 1,
        enrichmentProcessed: latest.enrichmentProcessed + 1,
        cursorPosition: itemIndex,
        cursorTrackId: target.trackId,
      })
      providerCalls += 1
    }

    if (latest.enrichmentProcessed === targets.length) return yield* complete()

    return {
      status: 'in_progress',
      operationId: operationIdValue,
      phase: 'enriching',
      processed: latest.enrichmentProcessed,
      failed: latest.enrichmentFailed,
      total: targets.length,
      cursorPosition: latest.cursorPosition,
      providerCalls,
    }
  })
}
