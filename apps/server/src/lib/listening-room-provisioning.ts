import type { oauthProvider } from '@better-auth/oauth-provider'
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  dispatchAuthEndpoint,
  getAuthoritativeSessionFromCtx,
} from 'better-auth/api'
import { eq, isNotNull } from 'drizzle-orm'
import { Option, Schema } from 'effect'

import type { DatabaseClient } from '@/db/layer'
import { oauthClient, oauthClientResource, oauthResource } from '@/db/oauth.schema'
import type { ConfigService } from '@/services/config.service'

import {
  listeningClientReference,
  listeningRoomCallback,
  listeningRoomClientId,
  listeningRoomName,
  listeningRoomScopes,
} from './listening-room-client'
import { listeningAuthRequest } from './listening-room-onboarding'

export const wasProvisionedForListeningRoom = async (db: DatabaseClient, clientId: string) => {
  const [client] = await db
    .select({ reference: oauthClient.referenceId })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, clientId))
    .limit(1)

  return client?.reference === listeningClientReference
}

export const listeningRoomPreset = (config: ConfigService) => {
  const callback = listeningRoomCallback(config.app.nodeEnv === 'production')
  const resource = config.mcp?.resourceUrl

  if (!callback || !resource) return undefined

  return {
    client_name: listeningRoomName,
    application_type: 'web' as const,
    token_endpoint_auth_method: 'client_secret_basic',
    require_pkce: true,
    skip_consent: false,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code' as const],
    redirect_uris: [callback],
    scope: listeningRoomScopes.join(' '),
    resources: [resource],
  }
}

export const isLiveListeningAdmin = Schema.is(
  Schema.Struct({
    user: Schema.Struct({ role: Schema.Literal('admin'), banned: Schema.Literal(false) }),
    session: Schema.Struct({ impersonatedBy: Schema.optional(Schema.Null) }),
  }),
)

const JsonStrings = Schema.fromJsonString(Schema.Array(Schema.String))

const jsonMatches = (stored: string | null, expected: ReadonlyArray<string>) => {
  const values = Schema.decodeUnknownOption(JsonStrings)(stored).pipe(Option.getOrUndefined)

  return values?.length === expected.length && expected.every((value) => values.includes(value))
}

export const inspectListeningClient = async (db: DatabaseClient, config: ConfigService) => {
  const id = listeningRoomClientId()
  const preset = listeningRoomPreset(config)

  if (!id || !preset) return 'disabled'

  const [row] = await db
    .select({
      name: oauthClient.name,
      confidential: isNotNull(oauthClient.clientSecret),
      disabled: oauthClient.disabled,
      discoveryId: oauthClient.clientDiscoveryId,
      reference: oauthClient.referenceId,
      applicationType: oauthClient.applicationType,
      authMethod: oauthClient.tokenEndpointAuthMethod,
      pkce: oauthClient.requirePKCE,
      skipConsent: oauthClient.skipConsent,
      scopes: oauthClient.scopes,
      clientCredentialsScopes: oauthClient.clientCredentialsScopes,
      grants: oauthClient.grantTypes,
      responses: oauthClient.responseTypes,
      redirects: oauthClient.redirectUris,
    })
    .from(oauthClient)
    .where(eq(oauthClient.clientId, id))
    .limit(1)

  if (!row) {
    const [prior] = await db
      .select({ id: oauthClient.clientId })
      .from(oauthClient)
      .where(eq(oauthClient.referenceId, listeningClientReference))
      .limit(1)

    return prior ? 'mismatch' : 'absent'
  }

  if (
    row.disabled !== false ||
    row.discoveryId !== null ||
    row.reference !== listeningClientReference ||
    row.name !== preset.client_name ||
    !row.confidential ||
    row.applicationType !== preset.application_type ||
    row.authMethod !== preset.token_endpoint_auth_method ||
    row.pkce !== preset.require_pkce ||
    row.skipConsent !== preset.skip_consent ||
    !jsonMatches(row.scopes, listeningRoomScopes) ||
    !jsonMatches(row.clientCredentialsScopes, []) ||
    !jsonMatches(row.grants, preset.grant_types) ||
    !jsonMatches(row.responses, preset.response_types) ||
    !jsonMatches(row.redirects, preset.redirect_uris)
  )
    return 'mismatch'

  const links = await db
    .select({
      resource: oauthClientResource.resourceId,
      disabled: oauthResource.disabled,
    })
    .from(oauthClientResource)
    .innerJoin(oauthResource, eq(oauthResource.identifier, oauthClientResource.resourceId))
    .where(eq(oauthClientResource.clientId, id))
    .limit(2)

  return links.length === 1 &&
    links[0]?.resource === config.mcp?.resourceUrl &&
    links[0]?.disabled === false
    ? 'ready'
    : 'mismatch'
}

const Action = Schema.Struct({ action: Schema.Literals(['create', 'read', 'rotate']) })

const Metadata = Schema.Record(Schema.String, Schema.Unknown)

const Credentials = Schema.Struct({
  client_id: Schema.String,
  client_secret: Schema.NonEmptyString,
})

export const provisionListeningRoomClient = (
  provider: ReturnType<typeof oauthProvider>,
  config: ConfigService,
  db: DatabaseClient,
) =>
  createAuthEndpoint(
    '/listening-room/managed-client',
    {
      method: 'POST',
      metadata: { noStore: true },
    },
    async (ctx) => {
      const state = listeningAuthRequest.getStore()
      const issuer = URL.parse(config.mcp?.issuer ?? '')
      const origin = ctx.headers?.get('origin')

      const website =
        origin === config.urls.frontend &&
        origin.startsWith('https://') &&
        ctx.headers?.get('sec-fetch-site') === 'same-origin'

      const session = await getAuthoritativeSessionFromCtx(ctx)

      if (
        !state ||
        !issuer ||
        (!website && origin !== issuer.origin) ||
        !isLiveListeningAdmin(session)
      )
        throw new APIError('FORBIDDEN')

      const { action } = Schema.decodeUnknownOption(Action)(ctx.body, {
        onExcessProperty: 'error',
      }).pipe(
        Option.getOrThrowWith(
          () => new APIError('BAD_REQUEST', { message: 'Expected a managed client action only' }),
        ),
      )

      const clientId = listeningRoomClientId()
      const preset = listeningRoomPreset(config)
      const status = await inspectListeningClient(db, config)

      if (!clientId || !preset || status === 'disabled') throw new APIError('NOT_FOUND')

      if (action === 'read') return ctx.json({ client_id: clientId, status })

      if (action === 'create' ? status !== 'absent' : status !== 'ready')
        throw new APIError('CONFLICT', {
          message: 'Inspect the configured listening room client before proceeding',
        })

      state.manage = action

      try {
        const input = {
          context: ctx.context,
          headers: ctx.headers,
          request: ctx.request,
          asResponse: true as const,
        }

        const result =
          action === 'create'
            ? await dispatchAuthEndpoint(provider.endpoints.adminCreateOAuthClient, {
                ...input,
                body: preset,
              })
            : await dispatchAuthEndpoint(provider.endpoints.rotateClientSecret, {
                ...input,
                body: { client_id: clientId },
              })

        if (!(result instanceof Response) || !result.ok)
          throw new APIError('CONFLICT', {
            message: 'Managed client operation failed; inspect its current state',
          })

        const credentials = Schema.decodeUnknownOption(Credentials)(await result.json()).pipe(
          Option.getOrUndefined,
        )

        if (
          credentials?.client_id !== clientId ||
          (await inspectListeningClient(db, config)) !== 'ready'
        )
          throw new APIError('CONFLICT', {
            message: 'Managed client configuration needs inspection',
          })

        return ctx.json(credentials)
      } finally {
        delete state.manage
      }
    },
  )

export const enforceListeningManagedPreset = (config: ConfigService) =>
  createAuthMiddleware(async (ctx) => {
    const preset = listeningRoomPreset(config)
    const parsed = Schema.decodeUnknownOption(Metadata)(ctx.body).pipe(Option.getOrUndefined)

    if (
      listeningAuthRequest.getStore()?.manage !== 'create' ||
      !preset ||
      !parsed ||
      Object.keys(parsed).length !== Object.keys(preset).length ||
      Object.entries(preset).some(
        ([key, value]) => JSON.stringify(value) !== JSON.stringify(parsed[key]),
      )
    )
      throw new APIError('FORBIDDEN')
  })
