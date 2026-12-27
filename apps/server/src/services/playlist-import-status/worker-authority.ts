import {
  canAuthorizeMcp,
  type McpScope,
  McpScopes,
  OAuthClientId,
  OAuthGrantId,
} from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import { ROLES, Role } from '@gbfm/core/roles'
import { sql, type SQL } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import type { CommandCheckpoint } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'

const operationId = Schema.String.check(Schema.makeFilter((value) => /^[a-f0-9]{64}$/.test(value)))

const databaseNow = sql`CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)`

const authorityRow = Schema.Struct({
  operationId,
  actorId: UserId,
  clientId: OAuthClientId,
  resource: Schema.String.check(Schema.isMaxLength(2048)),
  grantId: OAuthGrantId,
  scopes: Schema.fromJsonString(McpScopes),
  sessionId: Schema.NullOr(Schema.String.check(Schema.isMaxLength(2048))),
})

export type PlaylistWorkerAuthority = typeof authorityRow.Type

export type ResolvedPlaylistWorkerAuthority = PlaylistWorkerAuthority & {
  readonly liveGuard: SQL
}

const denied = () =>
  new McpToolError({ code: 'access_denied', message: 'Playlist worker authority denied.' })

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Playlist worker authority unavailable.',
  })

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid playlist worker authority input.' })

const roleGuard = (actorId: string, scopes: ReadonlyArray<McpScope>) => {
  const roles = ROLES.filter((role) =>
    canAuthorizeMcp({ role: Role.make(role), banned: false }, scopes),
  )

  if (roles.length === 0) return sql`0`

  return sql`u.id=${actorId} AND u.banned=0 AND u.role IN (${sql.join(
    roles.map((role) => sql`${role}`),
    sql`, `,
  )})`
}

/** Live grant authority guard for durable worker execution. Stores no token:
 * checks current account role/ban, client/resource state, consent scopes and
 * resource, grant revocation, optional session expiry and current resource policy.
 */
export const playlistWorkerAuthorityLiveGuard = (authority: PlaylistWorkerAuthority): SQL =>
  sql`EXISTS (
    SELECT 1 FROM playlist_worker_authorities a
    JOIN playlist_import_statuses s ON s.operation_id=a.operation_id
    JOIN user u ON u.id=a.actor_id
    JOIN oauth_client c ON c.client_id=a.client_id
    JOIN oauth_resource r ON r.identifier=a.resource
    WHERE a.operation_id=${authority.operationId}
      AND a.actor_id=${authority.actorId}
      AND a.client_id=${authority.clientId}
      AND a.resource=${authority.resource}
      AND a.grant_id=${authority.grantId}
      AND json_valid(a.scopes) AND json(a.scopes)=json(${JSON.stringify(authority.scopes)})
      AND s.actor_id=a.actor_id AND s.client_id=a.client_id AND s.resource=a.resource
      AND ${roleGuard(authority.actorId, authority.scopes)}
      AND COALESCE(c.disabled,0)=0 AND COALESCE(r.disabled,0)=0
      AND NOT EXISTS (SELECT 1 FROM editorial_oauth_revoked_grant g
        WHERE g.reference_id=a.grant_id AND g.client_id=a.client_id)
      AND EXISTS (SELECT 1 FROM oauth_consent consent
        WHERE consent.reference_id=a.grant_id AND consent.client_id=a.client_id
          AND consent.user_id=a.actor_id
          AND CASE WHEN json_valid(consent.resources) AND json_type(consent.resources)='array'
            THEN EXISTS (SELECT 1 FROM json_each(consent.resources) res WHERE res.value=a.resource)
            ELSE 0 END
          AND CASE WHEN json_valid(consent.scopes) AND json_type(consent.scopes)='array'
            THEN NOT EXISTS (SELECT 1 FROM json_each(a.scopes) req
              WHERE NOT EXISTS (SELECT 1 FROM json_each(consent.scopes) granted
                WHERE granted.value=req.value))
            ELSE 0 END)
      AND (a.session_id IS NULL OR EXISTS (SELECT 1 FROM session sess
        WHERE sess.id=a.session_id AND sess.user_id=a.actor_id AND sess.expires_at>${databaseNow}))
      AND CASE WHEN r.allowed_scopes IS NULL THEN 1
        WHEN json_valid(r.allowed_scopes) AND json_type(r.allowed_scopes)='array'
          THEN NOT EXISTS (SELECT 1 FROM json_each(a.scopes) req
            WHERE NOT EXISTS (SELECT 1 FROM json_each(r.allowed_scopes) allowed
              WHERE allowed.value=req.value))
        ELSE 0 END
  )`

const parseOperation = (raw: Schema.Json) =>
  Schema.decodeUnknownEffect(Schema.Struct({ operationId }), { onExcessProperty: 'error' })(
    raw,
  ).pipe(Effect.mapError(invalid))

/** Resolve a persisted worker grant and expose a request-independent authority
 * checkpoint whose liveGuard rechecks revocation, role, ban, client, resource,
 * consent and scope policy inside every SQL mutation. */
export const resolvePlaylistWorkerAuthority = Effect.fn('playlist.workerAuthority')(function* (
  raw: Schema.Json,
) {
  const db = yield* Database
  const input = yield* parseOperation(raw)

  const fetched = yield* Effect.tryPromise({
    try: () =>
      db.get(sql`SELECT operation_id AS operationId,actor_id AS actorId,client_id AS clientId,
          resource,grant_id AS grantId,scopes,session_id AS sessionId
        FROM playlist_worker_authorities WHERE operation_id=${input.operationId}`),
    catch: unavailable,
  })

  if (!fetched) return yield* denied()

  const row = yield* Schema.decodeUnknownEffect(authorityRow)(fetched).pipe(
    Effect.mapError(() => denied()),
  )

  const liveGuard = playlistWorkerAuthorityLiveGuard(row)

  const checkpoint = Effect.fn('playlist.workerAuthority.checkpoint')(function* (
    requiredScopes: ReadonlyArray<McpScope>,
  ) {
    if (!requiredScopes.every((scope) => row.scopes.includes(scope))) return yield* denied()

    const current = yield* Effect.tryPromise({
      try: () => db.get(sql`SELECT CASE WHEN (${liveGuard}) THEN 1 ELSE 0 END AS authorized`),
      catch: unavailable,
    })

    const decoded = yield* Schema.decodeUnknownEffect(
      Schema.Struct({ authorized: Schema.Literals([0, 1]) }),
    )(current).pipe(Effect.mapError(unavailable))

    if (decoded.authorized !== 1) return yield* denied()

    return {
      actorId: row.actorId,
      clientId: row.clientId,
      resource: row.resource,
      liveGuard,
    } satisfies CommandCheckpoint
  })

  return { ...row, liveGuard, checkpoint }
})
