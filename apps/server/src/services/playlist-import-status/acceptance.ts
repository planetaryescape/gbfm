import { type McpScope, McpScopes, OAuthGrantId } from '@gbfm/core/editorial-mcp'
import { SessionId } from '@gbfm/core/identity'
import { type SQL, sql } from 'drizzle-orm'
import { Option, Schema } from 'effect'

import type { CommandCheckpoint } from '@/mcp/command-authority'
import type { OperationContext } from '@/mcp/operations/store'

import { PlaylistAcceptedIntent, playlistImportAcceptedIntentStatement } from './accepted-intent'

export const PlaylistWorkerIdentity = Schema.Struct({
  grantId: OAuthGrantId,
  scopes: McpScopes,
  sessionId: Schema.NullOr(SessionId),
})

export type PlaylistWorkerIdentity = typeof PlaylistWorkerIdentity.Type

export interface PlaylistWorkerIdentityInput {
  readonly grantId?: string | undefined
  readonly scopes?: ReadonlyArray<McpScope> | undefined
  readonly sessionId?: string | null | undefined
}

export const decodePlaylistWorkerIdentity = (raw: PlaylistWorkerIdentityInput) =>
  Schema.decodeUnknownOption(PlaylistWorkerIdentity)(raw)

/** Attach specialized importing state to the SAME pending receipt. The caller's
 * final assertion must prove this status's physical marker. Acceptance is not a
 * created playlist, provider success or queue delivery. No source data is stored.
 * Call only after the owning orchestration has admitted its provider operation.
 */
export const playlistImportAcceptanceStatement = (input: {
  readonly ctx: OperationContext
  readonly authority: CommandCheckpoint
  readonly target?: { readonly playlistId: string; readonly playlistRevision: number } | undefined
}) => {
  const { ctx, authority, target } = input
  const now = sql`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

  return ctx.prepare(sql`INSERT INTO playlist_import_statuses
    (operation_id,actor_id,client_id,resource,playlist_id,playlist_revision,phase,created_at,updated_at,
      last_attempt_id,attempt_id,generation,lease_until)
    SELECT ${ctx.operationId},${authority.actorId},${authority.clientId},${authority.resource},
      ${target?.playlistId ?? null},${target?.playlistRevision ?? null},
      'importing',${now},${now},${ctx.attemptId},${ctx.attemptId},1,${now}+60000
    WHERE (${ctx.fence}) AND (${authority.liveGuard})
      AND EXISTS (SELECT 1 FROM mcp_operations WHERE id=${ctx.operationId}
        AND actor_id=${authority.actorId} AND client_id=${authority.clientId})`)
}

/** Attach a durable OAuth grant binding to the same status acceptance batch.
 * Stores only grant identity and scope snapshot, never credentials. The caller's
 * final assertion must prove both the status marker and authority row exist.
 */
export const playlistImportWorkerAcceptanceStatements = (input: {
  readonly ctx: OperationContext
  readonly authority: CommandCheckpoint
  readonly worker: PlaylistWorkerIdentityInput
  readonly intent: unknown
}) => {
  const { ctx, authority } = input
  const decoded = decodePlaylistWorkerIdentity(input.worker)

  if (Option.isNone(decoded))
    throw new Error('Playlist worker identity requires grant, scopes and explicit session binding.')

  const worker = decoded.value
  const intent = Schema.decodeUnknownSync(PlaylistAcceptedIntent)(input.intent)
  const now = sql`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

  return [
    playlistImportAcceptanceStatement({
      ctx,
      authority,
      target:
        intent.targetPlaylistId === null || intent.targetRevision === null
          ? undefined
          : {
              playlistId: intent.targetPlaylistId,
              playlistRevision: intent.targetRevision,
            },
    }),
    ctx.prepare(sql`INSERT INTO playlist_worker_authorities
      (operation_id,actor_id,client_id,resource,grant_id,scopes,session_id,created_at)
      SELECT ${ctx.operationId},${authority.actorId},${authority.clientId},${authority.resource},
        ${worker.grantId},${JSON.stringify(worker.scopes)},${worker.sessionId},${now}
      WHERE (${ctx.fence}) AND (${authority.liveGuard})
        AND EXISTS (SELECT 1 FROM playlist_import_statuses s
          WHERE s.operation_id=${ctx.operationId} AND s.last_attempt_id=${ctx.attemptId}
            AND s.actor_id=${authority.actorId} AND s.client_id=${authority.clientId}
            AND s.resource=${authority.resource})`),
    playlistImportAcceptedIntentStatement({
      ctx,
      authority,
      intent: input.intent,
    }),
  ] as const
}

export const playlistImportWorkerAcceptanceAssertion = (input: {
  readonly ctx: OperationContext
  readonly authority: CommandCheckpoint
  readonly worker: PlaylistWorkerIdentityInput
  readonly intent: unknown
  readonly extraGuard?: SQL | undefined
}) => {
  const { ctx, authority } = input
  const decoded = decodePlaylistWorkerIdentity(input.worker)

  if (Option.isNone(decoded))
    throw new Error('Playlist worker identity requires grant, scopes and explicit session binding.')

  const worker = decoded.value
  const intent = Schema.decodeUnknownSync(PlaylistAcceptedIntent)(input.intent)

  return sql`(${ctx.fence}) AND (${authority.liveGuard})
    AND EXISTS (SELECT 1 FROM playlist_import_statuses s
      WHERE s.operation_id=${ctx.operationId} AND s.last_attempt_id=${ctx.attemptId}
        AND s.actor_id=${authority.actorId} AND s.client_id=${authority.clientId}
        AND s.resource=${authority.resource}
        AND s.phase='importing' AND s.generation=1
        AND s.playlist_id IS ${intent.targetPlaylistId}
        AND s.playlist_revision IS ${intent.targetRevision})
    AND EXISTS (SELECT 1 FROM playlist_worker_authorities a
      WHERE a.operation_id=${ctx.operationId} AND a.actor_id=${authority.actorId}
        AND a.client_id=${authority.clientId} AND a.resource=${authority.resource}
        AND a.grant_id=${worker.grantId}
        AND json_valid(a.scopes) AND json(a.scopes)=json(${JSON.stringify(worker.scopes)})
        AND a.session_id IS ${worker.sessionId})
    AND EXISTS (SELECT 1 FROM playlist_import_accepted_intents i
      WHERE i.operation_id=${ctx.operationId} AND i.mode=${intent.mode}
        AND i.source_key=${intent.sourceKey}
        AND i.target_playlist_id IS ${intent.targetPlaylistId}
        AND i.target_revision IS ${intent.targetRevision}
        AND i.item_limit=${intent.itemLimit} AND i.page_limit=${intent.pageLimit}
        AND i.overwrite_policy=${intent.overwritePolicy}
        AND i.initial_cursor_offset=${intent.initialCursorOffset})
    ${input.extraGuard ? sql`AND (${input.extraGuard})` : sql``}`
}
