import { oauthProvider } from '@better-auth/oauth-provider'
import {
  canAuthorizeMcp,
  EditorialAccount,
  McpScope,
  McpScopes,
  OAuthClientId,
  OAuthGrantId,
} from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import { generateRandomString } from 'better-auth/crypto'
import { and, eq } from 'drizzle-orm'
import { Effect, Match, Option, Redacted, Schema } from 'effect'

import { user as userTable, verification } from '@/db/auth.schema'
import type { DatabaseClient } from '@/db/layer'
import {
  editorialOAuthEpoch,
  editorialOAuthRevokedGrant,
  oauthRefreshToken,
  oauthResource,
} from '@/db/oauth.schema'
import {
  BoundedOAuthRegistrationPayload,
  EditorialTokenExchange,
  NativeOAuthRegistration,
} from '@/lib/editorial-oauth-policy-model'
import { hashEditorialOAuthToken } from '@/lib/editorial-oauth-token'
import type { ConfigService } from '@/services/config.service'

import {
  isListeningRoomClient,
  listeningClientReference,
  listeningRoomClientId,
  listeningRoomName,
} from './listening-room-client'
import {
  ensureListeningAccountReady,
  isListeningAuthorization,
  listeningAuthRequest,
  matchesListeningScopes,
  verifiedListeningQuery,
} from './listening-room-onboarding'
import {
  enforceListeningManagedPreset,
  inspectListeningClient,
  isLiveListeningAdmin,
  provisionListeningRoomClient,
  wasProvisionedForListeningRoom,
} from './listening-room-provisioning'

export const editorialOAuthPlugins = (config: ConfigService, db: DatabaseClient) => {
  const mcp = config.mcp

  if (!mcp) return []

  const forbidden = () =>
    new APIError('FORBIDDEN', {
      code: 'EDITORIAL_PERMISSION_REQUIRED',
      message: 'Editorial permission required',
    })

  const parseUserId = (value: string) =>
    Schema.decodeUnknownOption(UserId)(value).pipe(Option.getOrThrowWith(forbidden))

  const GrantSession = Schema.Struct({ impersonatedBy: Schema.optional(Schema.NullOr(UserId)) })

  const parseString = Schema.decodeUnknownOption(Schema.String)

  const parseQueryValue = Schema.decodeUnknownOption(
    Schema.Union([Schema.String, Schema.Array(Schema.String)]),
  )

  const authorizeAccount = async (userId: UserId, scopes: McpScopes = ['posts:read']) => {
    const [[resource], [row]] = await Promise.all([
      db
        .select({ disabled: oauthResource.disabled, allowedScopes: oauthResource.allowedScopes })
        .from(oauthResource)
        .where(eq(oauthResource.identifier, mcp.resourceUrl))
        .limit(1)
        .catch(() => {
          throw new APIError('SERVICE_UNAVAILABLE', { message: 'MCP resource unavailable' })
        }),
      db
        .select({ role: userTable.role, banned: userTable.banned })
        .from(userTable)
        .where(eq(userTable.id, userId))
        .limit(1)
        .catch(async () => {
          await Effect.runPromise(
            Effect.logError('editorial.authorization.unavailable', {
              operation: 'account.lookup',
              dependency: 'database',
            }),
          )
          throw new APIError('SERVICE_UNAVAILABLE', { message: 'Editorial account unavailable' })
        }),
    ])

    const policy = Schema.decodeUnknownOption(
      Schema.Struct({
        disabled: Schema.NullOr(Schema.Boolean),
        allowedScopes: Schema.NullOr(Schema.fromJsonString(Schema.Array(McpScope))),
      }),
    )(resource).pipe(
      Option.getOrThrowWith(
        () => new APIError('SERVICE_UNAVAILABLE', { message: 'MCP resource unavailable' }),
      ),
    )

    if (
      policy.disabled ||
      scopes.some((scope) => policy.allowedScopes !== null && !policy.allowedScopes.includes(scope))
    )
      throw new APIError('BAD_REQUEST', {
        error: 'invalid_scope',
        error_description:
          'Requested permissions are not enabled for this GBFM environment. An operator must enable them before you reconnect; signing in again cannot enable them.',
      })

    const account = Schema.decodeUnknownOption(EditorialAccount)(row).pipe(
      Option.getOrThrowWith(forbidden),
    )

    if (!canAuthorizeMcp(account, scopes)) throw forbidden()
  }

  const assertListeningClient = async () => {
    if ((await inspectListeningClient(db, config)) !== 'ready')
      throw new APIError('SERVICE_UNAVAILABLE', { message: 'Listening Room client unavailable' })
  }

  const assertListeningAccount = async (clientId: string, userId: string) => {
    if (isListeningRoomClient(clientId)) {
      await assertListeningClient()
      await ensureListeningAccountReady(db, userId)
    } else if (await wasProvisionedForListeningRoom(db, clientId)) {
      throw new APIError('SERVICE_UNAVAILABLE', { message: 'Listening Room client unavailable' })
    }
  }

  const policy = [
    {
      id: 'editorial-oauth-policy' satisfies 'editorial-oauth-policy',
      hooks: {
        before: [
          {
            matcher: (ctx) => ctx.path === '/sign-up/email' && ctx.body?.oauth_query !== undefined,
            handler: createAuthMiddleware(async (ctx) => {
              const query = parseString(ctx.body?.oauth_query).pipe(Option.getOrElse(() => ''))

              if (query.length > 16384) return
              const clientId = new URLSearchParams(query).get('client_id')

              if (
                clientId &&
                (isListeningRoomClient(clientId) ||
                  (await wasProvisionedForListeningRoom(db, clientId)))
              )
                throw new APIError('BAD_REQUEST', {
                  message: 'Continue with the Listening Room sign-in code',
                })
            }),
          },
          {
            matcher: (ctx) => ctx.path === '/admin/oauth2/create-client',
            handler: enforceListeningManagedPreset(config),
          },
          {
            matcher: (ctx) => ctx.path?.startsWith('/oauth2/') ?? false,
            handler: createAuthMiddleware(async (ctx) => {
              const request = listeningAuthRequest.getStore()

              const continuation = parseString(ctx.body?.oauth_query).pipe(
                Option.getOrElse(() => ''),
              )

              const continuationIds =
                continuation.length <= 16384
                  ? new URLSearchParams(continuation).getAll('client_id')
                  : []

              const clientId = parseString(ctx.body?.client_id).pipe(Option.getOrElse(() => ''))

              if (
                ctx.path === '/oauth2/public-client-prelogin' &&
                (continuationIds.some(isListeningRoomClient) || isListeningRoomClient(clientId))
              ) {
                const signed = await verifiedListeningQuery(
                  continuation,
                  ctx.context.secret,
                  config,
                )

                if (signed.get('client_id') !== clientId) throw forbidden()
                await assertListeningClient()

                return ctx.json({ client_name: listeningRoomName, listening_room: true })
              }

              if (ctx.path === '/oauth2/authorize') {
                const query = new URLSearchParams()

                for (const [key, value] of Object.entries(ctx.query ?? {})) {
                  const parsed = parseQueryValue(value).pipe(Option.getOrUndefined)

                  if (parsed === undefined) continue

                  for (const entry of [parsed].flat()) query.append(key, entry)
                }

                if (query.getAll('client_id').some(isListeningRoomClient)) {
                  if (!request || !isListeningAuthorization(query, config))
                    throw new APIError('BAD_REQUEST', {
                      message: 'Invalid Listening Room authorization',
                    })
                  await assertListeningClient()
                  request.listeningOAuth = true
                } else {
                  const requestedClient = query.get('client_id')

                  if (
                    requestedClient &&
                    (await wasProvisionedForListeningRoom(db, requestedClient))
                  )
                    throw new APIError('SERVICE_UNAVAILABLE', {
                      message: 'Listening Room client unavailable',
                    })
                }
              }

              if (['/oauth2/consent', '/oauth2/continue'].includes(ctx.path)) {
                if (continuationIds.some(isListeningRoomClient)) {
                  if (!request) throw forbidden()
                  await verifiedListeningQuery(continuation, ctx.context.secret, config)
                  await assertListeningClient()

                  if (ctx.body?.scope !== undefined) throw forbidden()
                  request.listeningOAuth = true
                } else {
                  const [requestedClient] = continuationIds

                  if (
                    requestedClient &&
                    (await wasProvisionedForListeningRoom(db, requestedClient))
                  )
                    throw new APIError('SERVICE_UNAVAILABLE', {
                      message: 'Listening Room client unavailable',
                    })
                }
              }

              if (['/oauth2/authorize', '/oauth2/consent', '/oauth2/continue'].includes(ctx.path)) {
                const session = await getSessionFromCtx(ctx)

                if (session) {
                  const grantSession = Schema.decodeUnknownOption(GrantSession)(
                    session.session,
                  ).pipe(Option.getOrThrowWith(forbidden))

                  if (grantSession.impersonatedBy) throw forbidden()
                  const query = Schema.decodeUnknownOption(Schema.String)(ctx.query?.scope)

                  // Signed continuations are validated by the provider and postLogin below.
                  const scopes = Option.isSome(query)
                    ? Schema.decodeUnknownOption(McpScopes)(query.value.split(/\s+/)).pipe(
                        Option.getOrUndefined,
                      )
                    : undefined

                  if (ctx.path === '/oauth2/authorize')
                    await authorizeAccount(parseUserId(session.user.id), scopes)
                }
              }

              if (ctx.path === '/oauth2/token') {
                const requestedScope = Schema.decodeUnknownOption(
                  Schema.Struct({ scope: Schema.optional(Schema.String) }),
                )(ctx.body).pipe(Option.getOrUndefined)?.scope

                if (requestedScope !== undefined)
                  Schema.decodeUnknownOption(McpScopes)(requestedScope.split(/\s+/)).pipe(
                    Option.getOrThrowWith(
                      () =>
                        new APIError('BAD_REQUEST', {
                          error: 'invalid_scope',
                          error_description: 'Invalid MCP scope set',
                        }),
                    ),
                  )

                const exchange = Schema.decodeUnknownOption(EditorialTokenExchange)(ctx.body).pipe(
                  Option.getOrUndefined,
                )

                if (exchange)
                  await Match.value(exchange).pipe(
                    Match.discriminator('grant_type')('authorization_code', async (body) => {
                      const hash = await hashEditorialOAuthToken(Redacted.value(body.code))

                      const [code] = await db
                        .select()
                        .from(verification)
                        .where(eq(verification.identifier, hash))
                        .limit(1)

                      if (code) {
                        const payload = Schema.decodeUnknownOption(
                          Schema.fromJsonString(
                            Schema.Struct({
                              userId: UserId,
                              referenceId: Schema.optional(OAuthGrantId),
                              query: Schema.optional(
                                Schema.Struct({
                                  client_id: OAuthClientId,
                                  scope: Schema.optional(Schema.String),
                                }),
                              ),
                            }),
                          ),
                        )(code.value).pipe(
                          Option.getOrThrowWith(
                            () =>
                              new APIError('BAD_REQUEST', {
                                error: 'invalid_grant',
                                error_description: 'Invalid editorial grant',
                              }),
                          ),
                        )

                        const scopes =
                          payload.query?.scope === undefined
                            ? undefined
                            : Schema.decodeUnknownOption(McpScopes)(
                                payload.query.scope.split(/\s+/),
                              ).pipe(Option.getOrThrowWith(forbidden))

                        await authorizeAccount(payload.userId, scopes)

                        if (!payload.referenceId || !payload.query)
                          throw new APIError('BAD_REQUEST', {
                            error: 'invalid_grant',
                            error_description: 'Invalid editorial grant',
                          })

                        await assertListeningAccount(payload.query.client_id, payload.userId)

                        const [revoked] = await db
                          .select({ id: editorialOAuthRevokedGrant.id })
                          .from(editorialOAuthRevokedGrant)
                          .where(
                            and(
                              eq(editorialOAuthRevokedGrant.referenceId, payload.referenceId),
                              eq(editorialOAuthRevokedGrant.clientId, payload.query.client_id),
                            ),
                          )
                          .limit(1)

                        if (revoked)
                          throw new APIError('BAD_REQUEST', {
                            error: 'invalid_grant',
                            error_description: 'Editorial grant revoked',
                          })
                      }
                    }),
                    Match.discriminator('grant_type')('refresh_token', async (body) => {
                      const hash = await hashEditorialOAuthToken(Redacted.value(body.refresh_token))

                      const [refresh] = await db
                        .select()
                        .from(oauthRefreshToken)
                        .where(eq(oauthRefreshToken.token, hash))
                        .limit(1)

                      if (refresh) {
                        await authorizeAccount(
                          parseUserId(refresh.userId),
                          Schema.decodeUnknownOption(Schema.fromJsonString(McpScopes))(
                            refresh.scopes,
                          ).pipe(Option.getOrThrowWith(forbidden)),
                        )

                        await assertListeningAccount(refresh.clientId, refresh.userId)
                      }
                    }),
                    Match.exhaustive,
                  )
              }

              if (ctx.path === '/oauth2/register') {
                const registrationError = () =>
                  new APIError('BAD_REQUEST', {
                    message: 'Only bounded public native clients are supported',
                  })

                const payload = Schema.decodeUnknownOption(BoundedOAuthRegistrationPayload)(
                  ctx.body,
                ).pipe(Option.getOrThrowWith(registrationError))

                Schema.decodeUnknownOption(NativeOAuthRegistration)(payload).pipe(
                  Option.getOrThrowWith(registrationError),
                )
              }

              return undefined
            }),
          },
        ],
      },
    },
  ] satisfies Array<BetterAuthPlugin>

  const provider = oauthProvider({
    disableJwtPlugin: true,
    scopes: [...McpScope.literals],
    grantTypes: ['authorization_code', 'refresh_token'],
    loginPage: `${config.urls.frontend}/connect/gbfm`,
    consentPage: `${config.urls.frontend}/connect/gbfm/consent`,
    allowPublicClientPrelogin: true,
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    clientRegistrationDefaultApplicationType: 'native',
    clientRegistrationRequirePKCE: true,
    clientRegistrationDefaultScopes: ['posts:read', 'offline_access'],
    clientRegistrationAllowedScopes: McpScope.literals.filter(
      (scope) => scope !== 'posts:read' && scope !== 'offline_access',
    ),
    resources: [
      {
        identifier: mcp.resourceUrl,
        name: 'GBFM Editorial',
        allowedScopes: ['posts:read', 'offline_access', 'drafts:write'],
      },
    ],
    resourceSeedMode: 'insertOnly',
    clientRegistrationDefaultResources: [mcp.resourceUrl],
    enforcePerClientResources: true,
    resourcePrivileges: ({ action, resourceId, user, session }) =>
      listeningAuthRequest.getStore()?.manage === 'create' &&
      action === 'link' &&
      resourceId === mcp.resourceUrl &&
      isLiveListeningAdmin({ user, session }),
    clientPrivileges: ({ action, clientId, user, session }) => {
      if (!isLiveListeningAdmin({ user, session })) return false
      const allowed = listeningAuthRequest.getStore()?.manage

      return (
        (action === 'create' && allowed === 'create') ||
        (action === 'rotate' &&
          allowed === 'rotate' &&
          clientId !== undefined &&
          isListeningRoomClient(clientId))
      )
    },
    clientReference: () =>
      listeningAuthRequest.getStore()?.manage ? listeningClientReference : undefined,
    generateClientId: () =>
      (listeningAuthRequest.getStore()?.manage === 'create'
        ? listeningRoomClientId()
        : undefined) ?? generateRandomString(32, 'a-z', 'A-Z'),
    accessTokenExpiresIn: 900,
    refreshTokenReuseInterval: 0,
    codeExpiresIn: 120,
    rateLimit: { register: { window: 60, max: 5 } },
    postLogin: {
      page: `${config.urls.frontend}/connect/gbfm`,
      consentReferenceId: async ({ user, session, scopes }) => {
        const parsedScopes = Schema.decodeUnknownOption(McpScopes)(scopes).pipe(
          Option.getOrThrowWith(
            () =>
              new APIError('BAD_REQUEST', {
                error: 'invalid_scope',
                error_description: 'Invalid MCP scope set',
              }),
          ),
        )

        const grantSession = Schema.decodeUnknownOption(GrantSession)(session).pipe(
          Option.getOrThrowWith(forbidden),
        )

        if (grantSession.impersonatedBy) throw forbidden()
        const userId = parseUserId(user.id)

        const [, [existingEpoch]] = await Promise.all([
          authorizeAccount(userId, parsedScopes),
          db
            .select()
            .from(editorialOAuthEpoch)
            .where(eq(editorialOAuthEpoch.userId, user.id))
            .limit(1),
        ])

        if (listeningAuthRequest.getStore()?.listeningOAuth) {
          if (!matchesListeningScopes(parsedScopes)) throw forbidden()
          await ensureListeningAccountReady(db, user.id)
        }

        let epoch = existingEpoch

        if (!epoch) {
          await db
            .insert(editorialOAuthEpoch)
            .values({ userId: user.id, generation: crypto.randomUUID() })
            .onConflictDoNothing()

          ;[epoch] = await db
            .select()
            .from(editorialOAuthEpoch)
            .where(eq(editorialOAuthEpoch.userId, user.id))
            .limit(1)
        }

        if (!epoch)
          throw new APIError('INTERNAL_SERVER_ERROR', { message: 'Editorial grant unavailable' })

        return Schema.decodeUnknownSync(OAuthGrantId)(epoch.generation)
      },
      shouldRedirect: ({ user }) =>
        listeningAuthRequest.getStore()?.listeningOAuth === true && !user.emailVerified,
    },
  })

  return [
    ...policy,
    provider,
    {
      id: 'listening-room-provisioning',
      endpoints: {
        provisionListeningRoomClient: provisionListeningRoomClient(provider, config, db),
      },
    },
  ] satisfies Array<BetterAuthPlugin>
}
