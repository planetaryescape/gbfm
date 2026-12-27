import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { sql, type SQL } from 'drizzle-orm'
import { Schema } from 'effect'

import { playlistImportWorkerFence } from './statements'
import type { ResolvedPlaylistWorkerAuthority } from './worker-authority'

export const MAX_PLAYLIST_IMPORT_ITEMS = 500

export const PLAYLIST_ENRICHMENT_ITEM_OFFSET = MAX_PLAYLIST_IMPORT_ITEMS

const databaseNow = sql`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const itemIndex = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: PLAYLIST_ENRICHMENT_ITEM_OFFSET * 2 - 1 }),
)

const intentHash = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const entityId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const sourceKey = Schema.String.check(
  Schema.isMaxLength(300),
  Schema.isPattern(
    /^(?:url:sha256:[a-f0-9]{64}|spotify:(?:artist|album|track|playlist):[A-Za-z0-9]{1,256}|deezer:(?:artist|album|track|playlist):[0-9]{1,256}|youtube:(?:video|playlist):[A-Za-z0-9_-]{1,256})$/,
  ),
)

const childRequestId = Schema.String.check(Schema.isUUID(4))

const childAttemptId = Schema.String.check(Schema.isUUID(4))

const overwriteFields = Schema.Array(Schema.Literal('title')).check(Schema.isMaxLength(1))

const failureCode = Schema.Literals([
  'provider_unavailable',
  'source_changed',
  'authority_denied',
  'target_changed',
  'status_unavailable',
  'interrupted',
])

export type PlaylistItemFailureCode = typeof failureCode.Type

const worker = Schema.Struct({
  attemptId: Schema.String.check(Schema.isUUID(4)),
  generation: count,
  phase: Schema.Literals(['importing', 'enriching']),
})

const item = Schema.Struct({
  itemIndex,
  intentHash,
  childRequestId,
  sourceKey,
  mode: Schema.Literals(['import', 'refresh', 'enrich']),
  targetEntityId: Schema.NullOr(entityId),
  targetRevision: Schema.NullOr(count),
  overwriteFields,
}).check(
  Schema.makeFilter((value) => (value.targetEntityId === null) === (value.targetRevision === null)),
)

export const PlaylistItemIntentItem = item

export const PlaylistItemIntentOutcome = Schema.Union([
  Schema.Struct({ state: Schema.Literal('completed'), entityId }),
  Schema.Struct({ state: Schema.Literal('failed'), failureCode }),
])

const outcome = PlaylistItemIntentOutcome

const guard = (
  authority: ResolvedPlaylistWorkerAuthority,
  checked: typeof worker.Type,
  index: number,
) => sql`(${authority.liveGuard})
  AND (${playlistImportWorkerFence({
    operationId: authority.operationId,
    namespace: authority,
    attemptId: checked.attemptId,
    generation: checked.generation,
    phase: checked.phase,
  })})
  AND EXISTS (SELECT 1 FROM mcp_operations WHERE id=${authority.operationId}
    AND state IN ('complete','expired'))
  AND EXISTS (SELECT 1 FROM playlist_import_statuses status
    WHERE status.operation_id=${authority.operationId}
      AND (${checked.phase} <> 'importing'
        OR status.imported_total IS NULL
        OR status.imported_total BETWEEN ${index} AND ${MAX_PLAYLIST_IMPORT_ITEMS})
      AND (${checked.phase} <> 'enriching'
        OR status.enrichment_total IS NULL
        OR (${index} < ${PLAYLIST_ENRICHMENT_ITEM_OFFSET}
          AND status.enrichment_total BETWEEN ${index} AND ${MAX_PLAYLIST_IMPORT_ITEMS})
        OR (${index} >= ${PLAYLIST_ENRICHMENT_ITEM_OFFSET}
          AND ${index} - ${PLAYLIST_ENRICHMENT_ITEM_OFFSET} < status.enrichment_total
          AND status.enrichment_total <= ${MAX_PLAYLIST_IMPORT_ITEMS})))`

const childGuard = (
  authority: ResolvedPlaylistWorkerAuthority,
  checkedWorker: typeof worker.Type,
  checkedItem: typeof item.Type,
  child: { readonly fence: SQL; readonly attemptId: string },
) =>
  sql`(${guard(authority, checkedWorker, checkedItem.itemIndex)})
    AND (${child.fence})`

const immutableItemGuard = (
  checkedItem: typeof item.Type,
) => sql`intent_hash=${checkedItem.intentHash}
  AND child_request_id=${checkedItem.childRequestId}
  AND source_key=${checkedItem.sourceKey}
  AND mode=${checkedItem.mode}
  AND target_entity_id IS ${checkedItem.targetEntityId}
  AND target_revision IS ${checkedItem.targetRevision}
  AND overwrite_fields=${JSON.stringify(checkedItem.overwriteFields)}`

const existingItemGuard = (
  checkedItem: typeof item.Type,
) => sql`existing.intent_hash=${checkedItem.intentHash}
  AND existing.child_request_id=${checkedItem.childRequestId}
  AND existing.source_key=${checkedItem.sourceKey}
  AND existing.mode=${checkedItem.mode}
  AND existing.target_entity_id IS ${checkedItem.targetEntityId}
  AND existing.target_revision IS ${checkedItem.targetRevision}
  AND existing.overwrite_fields=${JSON.stringify(checkedItem.overwriteFields)}`

export const playlistImportItemIntentPendingStatement = (input: {
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly item: typeof item.Type
}) => {
  const checkedWorker = Schema.decodeUnknownSync(worker)(input.worker)
  const checkedItem = Schema.decodeUnknownSync(item)(input.item)

  return input.prepare(sql`INSERT INTO playlist_import_item_intents
    (operation_id,item_index,intent_hash,child_request_id,source_key,mode,
      target_entity_id,target_revision,overwrite_fields,state,entity_id,failure_code,
      child_attempt_id,created_at,updated_at)
    SELECT ${input.authority.operationId},${checkedItem.itemIndex},${checkedItem.intentHash},
      ${checkedItem.childRequestId},${checkedItem.sourceKey},${checkedItem.mode},
      ${checkedItem.targetEntityId},${checkedItem.targetRevision},
      ${JSON.stringify(checkedItem.overwriteFields)},'pending',NULL,NULL,NULL,
      ${databaseNow},${databaseNow}
    WHERE (${guard(input.authority, checkedWorker, checkedItem.itemIndex)})
      AND NOT EXISTS (SELECT 1 FROM playlist_import_item_intents existing
        WHERE existing.operation_id=${input.authority.operationId}
          AND existing.item_index=${checkedItem.itemIndex}
          AND existing.intent_hash<>${checkedItem.intentHash})
    ON CONFLICT(operation_id,item_index) DO NOTHING`)
}

export const playlistImportItemIntentRecordedAssertion = (input: {
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly item: typeof item.Type
}) => {
  const checkedWorker = Schema.decodeUnknownSync(worker)(input.worker)
  const checkedItem = Schema.decodeUnknownSync(item)(input.item)

  return sql`(${guard(input.authority, checkedWorker, checkedItem.itemIndex)})
    AND EXISTS (SELECT 1 FROM playlist_import_item_intents existing
      WHERE existing.operation_id=${input.authority.operationId}
        AND existing.item_index=${checkedItem.itemIndex}
        AND ${existingItemGuard(checkedItem)})`
}

export const playlistImportItemIntentPendingAssertion = (input: {
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly item: typeof item.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
}) => {
  const checkedWorker = Schema.decodeUnknownSync(worker)(input.worker)
  const checkedItem = Schema.decodeUnknownSync(item)(input.item)
  Schema.decodeUnknownSync(childAttemptId)(input.child.attemptId)

  return sql`(${childGuard(input.authority, checkedWorker, checkedItem, input.child)})
    AND EXISTS (SELECT 1 FROM playlist_import_item_intents existing
      WHERE existing.operation_id=${input.authority.operationId}
        AND existing.item_index=${checkedItem.itemIndex}
        AND ${existingItemGuard(checkedItem)}
        AND existing.state='pending' AND existing.child_attempt_id IS NULL)`
}

export const playlistImportItemIntentOutcomeStatement = (input: {
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly item: typeof item.Type
  readonly outcome: typeof outcome.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
}) => {
  const checkedWorker = Schema.decodeUnknownSync(worker)(input.worker)
  const checkedItem = Schema.decodeUnknownSync(item)(input.item)
  const checkedOutcome = Schema.decodeUnknownSync(outcome)(input.outcome)
  const attempt = Schema.decodeUnknownSync(childAttemptId)(input.child.attemptId)
  const entity = checkedOutcome.state === 'completed' ? checkedOutcome.entityId : null
  const failure = checkedOutcome.state === 'failed' ? checkedOutcome.failureCode : null

  return input.prepare(sql`UPDATE playlist_import_item_intents
    SET state=${checkedOutcome.state},entity_id=${entity},failure_code=${failure},
      child_attempt_id=${attempt},updated_at=${databaseNow}
    WHERE operation_id=${input.authority.operationId}
      AND item_index=${checkedItem.itemIndex}
      AND ${immutableItemGuard(checkedItem)}
      AND state='pending' AND child_attempt_id IS NULL
      AND (${childGuard(input.authority, checkedWorker, checkedItem, input.child)})`)
}

export const playlistImportItemIntentOutcomeAssertion = (input: {
  readonly authority: ResolvedPlaylistWorkerAuthority
  readonly worker: typeof worker.Type
  readonly item: typeof item.Type
  readonly outcome: typeof outcome.Type
  readonly child: { readonly fence: SQL; readonly attemptId: string }
}) => {
  Schema.decodeUnknownSync(worker)(input.worker)
  const checkedItem = Schema.decodeUnknownSync(item)(input.item)
  const checkedOutcome = Schema.decodeUnknownSync(outcome)(input.outcome)
  const attempt = Schema.decodeUnknownSync(childAttemptId)(input.child.attemptId)
  const entity = checkedOutcome.state === 'completed' ? checkedOutcome.entityId : null
  const failure = checkedOutcome.state === 'failed' ? checkedOutcome.failureCode : null

  return sql`EXISTS (SELECT 1 FROM playlist_import_item_intents existing
    WHERE existing.operation_id=${input.authority.operationId}
      AND existing.item_index=${checkedItem.itemIndex}
      AND ${existingItemGuard(checkedItem)}
      AND existing.state=${checkedOutcome.state}
      AND existing.entity_id IS ${entity}
      AND existing.failure_code IS ${failure}
      AND existing.child_attempt_id=${attempt})`
}

export const playlistImportItemIntentFailureCode = failureCode
