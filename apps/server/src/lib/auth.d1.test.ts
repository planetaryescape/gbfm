import type { D1Database } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Clock, Effect, Layer, Redacted, Result, Schema } from 'effect'
import { describe, expect, test, vi } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { emailDeliveryLogsTable } from '@/db/email.schema'
import * as databaseSchema from '@/db/exports'
import { Database, DatabaseLayer } from '@/db/layer'
import { getOrCreateEmailPreferencesByUserId } from '@/repositories/email-preferences.repository'
import { ConfigService, createConfig, type WorkerConfigBindings } from '@/services/config.service'
import { EditorialOAuth, EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { EmailTransport, type OutboundEmailMessage } from '@/services/email-transport.service'
import { withTestLayer } from '@/test/effect'
import { createMigratedD1Database } from '@/test/migrate-d1'

import { Auth, AuthLive } from './auth'
import { hashEditorialOAuthToken } from './editorial-oauth-token'
import { listeningRoomScopes } from './listening-room-client'

const workerBindings = (): WorkerConfigBindings => ({
  APP_STAGE: 'test',
  USER_CONTENT_BUCKET_NAME: 'user-content',
  MIXES_BUCKET_NAME: 'mixes',
  EMAIL_SENDER: 'noreply@mail.goosebumps.fm',
  SpotifyClientId: 'configured',
  SpotifyClientSecret: 'configured',
  SENTRY_BACKEND_DSN: 'configured',
  VITE_PUBLIC_SENTRY_DSN: 'configured',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'configured',
  OTEL_EXPORTER_OTLP_HEADERS: 'configured',
  CloudflareAnalyticsApiToken: 'test-analytics-token',
  BETTER_AUTH_SECRET: 'configured',
  BETTER_AUTH_URL: 'http://localhost',
  StorageProvider: 'aws',
  StorageEndpoint: 'configured',
  StorageRegion: 'configured',
  StorageAccessKeyId: 'configured',
  StorageSecretAccessKey: 'configured',
  StorageSigningEndpoint: 'configured',
})

const makeDeferredTransport = () => {
  const messages: Array<OutboundEmailMessage> = []
  let resolveStarted: (() => void) | undefined
  let resolveDelivery: (() => void) | undefined

  const started = new Promise<void>((resolve) => {
    resolveStarted = resolve
  })

  const delivered = new Promise<void>((resolve) => {
    resolveDelivery = resolve
  })

  return {
    messages,
    started,
    release: () => {
      if (resolveDelivery === undefined) throw new Error('Email delivery did not start')
      resolveDelivery()
    },
    layer: Layer.succeed(EmailTransport, {
      send: (message) =>
        Effect.promise(async () => {
          messages.push(message)

          if (resolveStarted === undefined) throw new Error('Email delivery started more than once')
          resolveStarted()
          await delivered

          return { provider: 'cloudflare' as const, messageId: 'password-reset-receipt' }
        }),
    }),
  }
}

const authLayer = (
  d1: D1Database,
  transport: ReturnType<typeof makeDeferredTransport>['layer'],
  queries?: Array<string>,
  bindings: WorkerConfigBindings = workerBindings(),
) => {
  const database =
    queries === undefined
      ? DatabaseLayer(d1)
      : Layer.succeed(
          Database,
          drizzle(d1, {
            schema: databaseSchema,
            logger: {
              logQuery: (query) => {
                queries.push(query)
              },
            },
          }),
        )

  const config = Layer.succeed(ConfigService, createConfig(bindings))

  const clock = Layer.succeed(Clock.Clock, {
    currentTimeMillis: Effect.sync(Date.now),
    currentTimeMillisUnsafe: Date.now,
    currentTimeNanos: Effect.sync(() => BigInt(Date.now()) * 1_000_000n),
    currentTimeNanosUnsafe: () => BigInt(Date.now()) * 1_000_000n,
    monotonicTimeNanos: Effect.sync(() => BigInt(Date.now()) * 1_000_000n),
    monotonicTimeNanosUnsafe: () => BigInt(Date.now()) * 1_000_000n,
    sleep: () => Effect.void,
  })

  const delivery = EmailDeliveryLive.pipe(
    Layer.provide(Layer.mergeAll(database, config, transport, clock)),
  )

  return AuthLive.pipe(Layer.provide(Layer.mergeAll(database, config, delivery, clock)))
}

describe('AuthLive password-reset delivery', () => {
  test('awaits the Better Auth reset callback until delivery persists its receipt', async () => {
    await using d1Resource = await createMigratedD1Database()
    const d1 = d1Resource.database
    const database = Effect.runSync(withTestLayer(Database, DatabaseLayer(d1)))
    const transport = makeDeferredTransport()
    const auth = await Effect.runPromise(withTestLayer(Auth, authLayer(d1, transport.layer)))

    await database.insert(user).values({
      id: crypto.randomUUID(),
      name: 'Reset listener',
      email: 'reset-listener@example.com',
    })

    const response = auth.handler(
      new Request('http://localhost/auth/request-password-reset', {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: 'http://localhost' },
        body: JSON.stringify({
          email: 'reset-listener@example.com',
          redirectTo: 'http://localhost/reset-password',
        }),
      }),
    )

    await transport.started
    await expect(
      Promise.race([response.then(() => 'resolved' as const), Promise.resolve('pending' as const)]),
    ).resolves.toBe('pending')

    transport.release()
    await expect(response).resolves.toMatchObject({ status: 200 })

    const [log] = await database.select().from(emailDeliveryLogsTable)
    expect(transport.messages).toHaveLength(1)
    expect(log).toMatchObject({
      status: 'SENT',
      provider: 'cloudflare',
      providerMessageId: 'password-reset-receipt',
    })
  })
})

test('AuthLive uses the explicit MCP issuer, durable rate limits and only trusted IP headers', async () => {
  await using resource = await createMigratedD1Database()

  const transport = Layer.succeed(EmailTransport, {
    send: () => Effect.succeed({ provider: 'cloudflare' as const, messageId: 'local-receipt' }),
  })

  const auth = await Effect.runPromise(
    withTestLayer(
      Auth,
      authLayer(resource.database, transport, undefined, {
        ...workerBindings(),
        SHARE_URL: 'https://editorial-test.localhost',
      }),
    ),
  )

  expect(auth.options.baseURL).toBe('https://editorial-test.localhost/auth')
  expect(auth.options.basePath).toBe('/auth')
  expect(auth.options.rateLimit).toMatchObject({ enabled: true, storage: 'database' })
  expect(auth.options.advanced?.ipAddress).toEqual({ ipAddressHeaders: ['cf-connecting-ip'] })

  const registration = await auth.handler(
    new Request('https://editorial-test.localhost/auth/oauth2/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': '192.0.2.79' },
      body: JSON.stringify({
        token_endpoint_auth_method: 'none',
        redirect_uris: ['http://127.0.0.1:38479/callback'],
      }),
    }),
  )

  expect(registration.status).toBe(201)
})

test('a provisioned Listening Room client completes scoped OAuth with a new OTP account', async () => {
  await using resource = await createMigratedD1Database()
  const db = Effect.runSync(withTestLayer(Database, DatabaseLayer(resource.database)))
  const origin = 'https://editorial-test.localhost'
  const frontend = 'https://listening-admin.localhost'
  const callback = 'https://listening-test.localhost/api/auth/gbfm/callback'
  const clientId = 'disposable-listening-client'
  const resourceUrl = `${origin}/mcp`
  const messages: Array<OutboundEmailMessage> = []

  const transport = Layer.succeed(EmailTransport, {
    send: (message) =>
      Effect.sync(() => {
        messages.push(message)

        return { provider: 'cloudflare' as const, messageId: `receipt-${messages.length}` }
      }),
  })

  vi.stubEnv('LISTENING_ROOM_CLIENT_ID', clientId)
  vi.stubEnv('LISTENING_ROOM_CALLBACK', callback)

  try {
    const auth = await Effect.runPromise(
      withTestLayer(
        Auth,
        authLayer(resource.database, transport, undefined, {
          ...workerBindings(),
          SHARE_URL: origin,
          FRONTEND_URL: frontend,
        }),
      ),
    )

    const request = (
      path: string,
      body?: Record<string, string | boolean | Array<string>>,
      headers?: HeadersInit,
    ) => {
      const head = new Headers(headers)

      if (!head.has('cf-connecting-ip')) head.set('cf-connecting-ip', '192.0.2.81')
      const init: RequestInit = { headers: head }

      if (body) {
        if (!head.has('origin'))
          head.set('origin', path === '/listening-room/managed-client' ? origin : frontend)
        head.set('content-type', 'application/json')
        init.method = 'POST'
        init.body = JSON.stringify(body)
      }

      return auth.handler(new Request(`${origin}/auth${path}`, init))
    }

    const cookies = (response: Response) =>
      response.headers
        .getSetCookie()
        .map((cookie) => cookie.split(';')[0])
        .join('; ')

    await db.insert(user).values([
      {
        id: 'fixture-admin',
        email: 'fixture-admin@example.test',
        name: 'Test administrator',
        role: 'admin',
      },
      {
        id: 'fixture-user',
        email: 'fixture-user@example.test',
        name: 'Test listener',
        emailVerified: true,
      },
    ])
    await db.insert(session).values([
      {
        id: 'fixture-admin-session',
        token: 'admin-session-token',
        userId: 'fixture-admin',
        expiresAt: new Date(Date.now() + 3600_000),
      },
      {
        id: 'fixture-user-session',
        token: 'user-session-token',
        userId: 'fixture-user',
        expiresAt: new Date(Date.now() + 3600_000),
      },
      {
        id: 'fixture-delegated-session',
        token: 'impersonating-admin-token',
        userId: 'fixture-admin',
        impersonatedBy: 'fixture-user',
        expiresAt: new Date(Date.now() + 3600_000),
      },
    ])
    await request('/get-session')
    await db
      .update(databaseSchema.oauthResource)
      .set({
        allowedScopes: JSON.stringify(listeningRoomScopes),
      })
      .where(eq(databaseSchema.oauthResource.identifier, resourceUrl))

    const manage = '/listening-room/managed-client'
    const admin = { authorization: 'Bearer admin-session-token' }
    expect((await request(manage, { action: 'create' })).status).toBe(403)
    expect(
      (await request(manage, { action: 'create' }, { authorization: 'Bearer user-session-token' }))
        .status,
    ).toBe(403)
    expect(
      (
        await request(
          manage,
          { action: 'create' },
          { authorization: 'Bearer impersonating-admin-token' },
        )
      ).status,
    ).toBe(403)
    expect((await request(manage, { action: 'create', skip_consent: true }, admin)).status).toBe(
      400,
    )
    expect(
      (await request('/oauth2/create-client', { redirect_uris: [callback] }, admin)).status,
    ).toBe(401)
    const browser = { ...admin, origin: frontend, 'sec-fetch-site': 'same-origin' }

    for (const headers of [
      { ...admin, origin: frontend },
      { ...browser, 'sec-fetch-site': 'same-site' },
      { ...browser, origin: 'https://www.goosebumps.fm' },
      { ...browser, authorization: 'Bearer impersonating-admin-token' },
      { ...browser, authorization: 'Bearer user-session-token' },
    ]) {
      expect((await request(manage, { action: 'create' }, headers)).status).toBe(403)
    }

    const provisioned = await request(manage, { action: 'create' }, browser)
    expect(provisioned.status).toBe(200)
    expect(provisioned.headers.get('cache-control')).toContain('no-store')

    const credentials = Schema.decodeUnknownSync(
      Schema.Struct({
        client_id: Schema.String,
        client_secret: Schema.NonEmptyString,
      }),
    )(await provisioned.json())

    expect(credentials.client_id).toBe(clientId)
    expect(await (await request(manage, { action: 'read' }, admin)).json()).toEqual({
      client_id: clientId,
      status: 'ready',
    })
    expect((await request(manage, { action: 'create' }, admin)).status).toBe(409)
    expect(
      (await request('/oauth2/client/rotate-secret', { client_id: clientId }, admin)).status,
    ).toBe(401)

    const verifier = 'a'.repeat(64)

    const authorize = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callback,
      response_type: 'code',
      scope: listeningRoomScopes.join(' '),
      resource: resourceUrl,
      code_challenge: await hashEditorialOAuthToken(verifier),
      code_challenge_method: 'S256',
      state: 'disposable-listening-oauth-state',
    })

    const start = await request(`/oauth2/authorize?${authorize}`)
    expect(start.status).toBe(302)
    const signed = new URL(start.headers.get('location') ?? '').searchParams

    const prelogin = await request('/oauth2/public-client-prelogin', {
      client_id: clientId,
      oauth_query: signed.toString(),
    })

    expect(await prelogin.json()).toEqual({
      client_name: 'Guidefari Listening Room',
      listening_room: true,
    })

    const optedOut = await getOrCreateEmailPreferencesByUserId('fixture-user', db)
    await db
      .update(databaseSchema.userEmailPreferencesTable)
      .set({
        promotionalEnabled: false,
        globalUnsubscribe: true,
      })
      .where(eq(databaseSchema.userEmailPreferencesTable.userId, 'fixture-user'))
    const beforeConnection = await getOrCreateEmailPreferencesByUserId('fixture-user', db)
    expect(beforeConnection.unsubscribeToken).toBe(optedOut.unsubscribeToken)

    const existing = await request(`/oauth2/authorize?${authorize}`, undefined, {
      authorization: 'Bearer user-session-token',
    })

    const existingConsent = new URL(existing.headers.get('location') ?? '')
    expect(existingConsent.pathname).toBe('/connect/gbfm/consent')

    const rejected = await request(
      '/oauth2/consent',
      {
        accept: false,
        oauth_query: existingConsent.searchParams.toString(),
      },
      { authorization: 'Bearer user-session-token' },
    )

    const redirectSchema = Schema.Struct({ redirect: Schema.Boolean, url: Schema.String })
    expect(rejected.status).toBe(200)
    const refused = new URL(Schema.decodeUnknownSync(redirectSchema)(await rejected.json()).url)
    expect(refused.searchParams.get('error')).toBe('access_denied')
    expect(refused.searchParams.get('code')).toBeNull()
    expect(await getOrCreateEmailPreferencesByUserId('fixture-user', db)).toEqual(beforeConnection)

    const email = 'new-listener@example.test'
    const send = '/email-otp/send-verification-otp'
    const verify = '/sign-in/email-otp'
    const startOtp = { email, type: 'sign-in', oauth_query: signed.toString() }
    expect((await request(send, { ...startOtp, oauth_query: authorize.toString() })).status).toBe(
      400,
    )
    const sent = await request(send, startOtp)
    expect(sent.status).toBe(200)
    expect(sent.headers.getSetCookie()[0]).toContain('__Host-gbfm-listening-otp-')
    expect(sent.headers.getSetCookie()[0]).toContain('HttpOnly')
    expect((await request(send, startOtp)).status).toBe(429)
    const otherContinuation = new URLSearchParams(signed)
    otherContinuation.set('state', 'tampered-listening-oauth-state')
    const message = messages[0]
    expect(message?.to).toBe(email)
    const otp = message?.text.match(/\b\d{6}\b/)?.[0]

    if (!otp) throw new Error('No OTP in disposable email')
    const answer = { email, otp, oauth_query: signed.toString() }
    expect((await request(verify, answer)).status).toBe(400)
    expect(
      (await request(verify, { ...answer, email: 'other@example.test' }, { cookie: cookies(sent) }))
        .status,
    ).toBe(400)
    expect(
      (
        await request(
          verify,
          { ...answer, oauth_query: otherContinuation.toString() },
          { cookie: cookies(sent) },
        )
      ).status,
    ).toBe(400)
    expect(
      (await request(verify, { ...answer, name: 'Forged public name' }, { cookie: cookies(sent) }))
        .status,
    ).toBe(400)
    const verified = await request(verify, answer, { cookie: cookies(sent) })
    expect(verified.status).toBe(200)
    const consent = new URL(Schema.decodeUnknownSync(redirectSchema)(await verified.json()).url)
    expect(consent.pathname).toBe('/connect/gbfm/consent')
    expect(
      (
        await request(verify, answer, {
          cookie: cookies(sent),
          'cf-connecting-ip': '192.0.2.82',
        })
      ).status,
    ).toBe(400)

    const [listener] = await db.select().from(user).where(eq(user.email, email))
    expect(listener).toMatchObject({
      name: 'Listener',
      emailVerified: true,
      signupOrigin: 'listening_reminder',
    })

    if (!listener) throw new Error('OTP account missing')
    expect(await db.select().from(databaseSchema.newsletterSubscribersTable)).toEqual([])
    expect(await getOrCreateEmailPreferencesByUserId(listener.id, db)).toMatchObject({
      promotionalEnabled: false,
      mixReleaseEnabled: false,
      globalUnsubscribe: false,
    })
    const sessionResponse = await request('/get-session', undefined, { cookie: cookies(verified) })
    expect(await sessionResponse.text()).not.toContain('signupOrigin')
    expect(messages).toHaveLength(1)

    await db
      .delete(databaseSchema.userEmailPreferencesTable)
      .where(eq(databaseSchema.userEmailPreferencesTable.userId, listener.id))
    await resource.database.exec(
      `CREATE TRIGGER listening_preference_failure
      BEFORE INSERT ON user_email_preferences
      BEGIN SELECT RAISE(ABORT, 'Disposable initialization failure'); END;`.replaceAll('\n', ' '),
    )
    const consentBody = { accept: true, oauth_query: consent.searchParams.toString() }
    const consentHeaders = { cookie: cookies(verified), accept: 'application/json' }
    expect((await request('/oauth2/consent', consentBody, consentHeaders)).status).toBe(503)

    const [noGrant] = await db
      .select()
      .from(databaseSchema.oauthConsent)
      .where(eq(databaseSchema.oauthConsent.userId, listener.id))

    expect(noGrant).toBeUndefined()
    await resource.database.exec('DROP TRIGGER listening_preference_failure')

    const accepted = await request('/oauth2/consent', consentBody, consentHeaders)
    expect(accepted.status).toBe(200)
    expect(await getOrCreateEmailPreferencesByUserId(listener.id, db)).toMatchObject({
      promotionalEnabled: false,
      mixReleaseEnabled: false,
      globalUnsubscribe: false,
    })
    const returned = new URL(Schema.decodeUnknownSync(redirectSchema)(await accepted.json()).url)
    expect(`${returned.origin}${returned.pathname}`).toBe(callback)
    expect(returned.searchParams.get('state')).toBe(authorize.get('state'))
    const code = returned.searchParams.get('code')

    if (!code) throw new Error('No authorization code')

    const token = await auth.handler(
      new Request(`${origin}/auth/oauth2/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${btoa(`${clientId}:${credentials.client_secret}`)}`,
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          code_verifier: verifier,
          redirect_uri: callback,
          resource: resourceUrl,
        }),
      }),
    )

    expect(token.status).toBe(200)

    const grant = Schema.decodeUnknownSync(
      Schema.Struct({
        access_token: Schema.NonEmptyString,
        refresh_token: Schema.NonEmptyString,
        scope: Schema.String,
        token_type: Schema.String,
      }),
    )(await token.json())

    expect({ scope: grant.scope, token_type: grant.token_type }).toMatchObject({
      scope: listeningRoomScopes.join(' '),
      token_type: 'Bearer',
    })

    const audiences = new Map<string, ReadonlyArray<string | undefined>>()

    for (const [type, credential] of [
      ['access_token', grant.access_token],
      ['refresh_token', grant.refresh_token],
    ]) {
      if (!type || !credential) throw new Error('Disposable OAuth credential missing')

      const introspection = await auth.handler(
        new Request(`${origin}/auth/oauth2/introspect`, {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            authorization: `Basic ${btoa(`${clientId}:${credentials.client_secret}`)}`,
          },
          body: new URLSearchParams({ token: credential, token_type_hint: type }),
        }),
      )

      expect(introspection.status).toBe(200)
      const claims = await introspection.json()
      expect(claims).toMatchObject({
        active: true,
        iss: `${origin}/auth`,
        client_id: clientId,
        sub: listener.id,
        scope: listeningRoomScopes.join(' '),
      })

      const audience = Schema.decodeUnknownSync(
        Schema.Struct({
          aud: Schema.optional(Schema.Union([Schema.String, Schema.Array(Schema.String)])),
        }),
      )(claims).aud

      audiences.set(type, [audience].flat())
    }

    expect(audiences.get('access_token')).toEqual([resourceUrl])
    const config = createConfig({ ...workerBindings(), SHARE_URL: origin, FRONTEND_URL: origin })

    const service = await Effect.runPromise(
      withTestLayer(
        EditorialOAuth,
        EditorialOAuthLive.pipe(
          Layer.provide(DatabaseLayer(resource.database)),
          Layer.provide(Layer.succeed(ConfigService, config)),
        ),
      ),
    )

    const verifyAccess = () =>
      Effect.runPromise(service.verify(Redacted.make(grant.access_token)).pipe(Effect.result))

    expect((await verifyAccess())._tag).toBe('Success')
    vi.stubEnv('LISTENING_ROOM_CLIENT_ID', undefined)
    const missingClient = await verifyAccess()
    expect(Result.isFailure(missingClient) && missingClient.failure._tag).toBe(
      'EditorialOAuthInvalidToken',
    )
  } finally {
    vi.unstubAllEnvs()
  }
}, 15_000)

test('joined cookie sessions read current roles, renew cookies and reject immediate revocation', async () => {
  await using d1Resource = await createMigratedD1Database()
  const database = Effect.runSync(withTestLayer(Database, DatabaseLayer(d1Resource.database)))

  const transport = Layer.succeed(EmailTransport, {
    send: () => Effect.succeed({ provider: 'cloudflare' as const, messageId: 'local-receipt' }),
  })

  const queries: Array<string> = []

  const auth = await Effect.runPromise(
    withTestLayer(Auth, authLayer(d1Resource.database, transport, queries)),
  )

  const signup = await auth.handler(
    new Request('http://localhost/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://localhost' },
      body: JSON.stringify({
        name: 'Revocation fixture',
        email: 'revocation@example.test',
        password: 'LocalTest123!',
      }),
    }),
  )

  expect(signup.status).toBe(200)

  const identity = Schema.decodeUnknownSync(
    Schema.Struct({ user: Schema.Struct({ id: Schema.String }) }),
  )(await signup.json())

  const cookie = signup.headers
    .getSetCookie()
    .map((value) => value.split(';')[0])
    .join('; ')

  const read = () =>
    auth.handler(new Request('http://localhost/auth/get-session', { headers: { cookie } }))

  const sessionIdentity = Schema.Struct({ user: Schema.Struct({ role: Schema.String }) })
  queries.length = 0
  expect(Schema.decodeUnknownSync(sessionIdentity)(await (await read()).json()).user.role).toBe(
    'user',
  )
  expect(queries).toHaveLength(1)
  expect(queries[0]).toContain('json_array')
  expect(queries[0]).toContain('"session"')
  expect(queries[0]).toContain('"user"')
  await database.update(user).set({ role: 'creator' }).where(eq(user.id, identity.user.id))
  queries.length = 0
  expect(Schema.decodeUnknownSync(sessionIdentity)(await (await read()).json()).user.role).toBe(
    'creator',
  )
  expect(queries).toHaveLength(1)
  expect((await read()).headers.getSetCookie()).toHaveLength(0)
  const previousExpiry = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000 - 60_000)
  await database
    .update(session)
    .set({ expiresAt: previousExpiry })
    .where(eq(session.userId, identity.user.id))
  queries.length = 0

  const renewed = await auth.api.getSession({
    headers: new Headers({ cookie }),
    returnHeaders: true,
  })

  const renewedIdentity = renewed.response
  expect(renewedIdentity).not.toBeNull()

  if (renewedIdentity === null) throw new Error('Session did not renew')
  expect(renewedIdentity.user.role).toBe('creator')
  expect(renewedIdentity.session.expiresAt.getTime()).toBeGreaterThan(previousExpiry.getTime())
  expect(
    renewed.headers.getSetCookie().some((value) => value.startsWith('better-auth.session_token=')),
  ).toBe(true)
  expect(queries).toHaveLength(2)

  const [persistedSession] = await database
    .select()
    .from(session)
    .where(eq(session.userId, identity.user.id))

  expect(persistedSession?.expiresAt.toISOString()).toBe(
    renewedIdentity.session.expiresAt.toISOString(),
  )
  expect(persistedSession).toBeDefined()

  if (persistedSession === undefined) throw new Error('Renewed session was not persisted')
  queries.length = 0
  const bearerHeaders = new Headers({ authorization: `Bearer ${persistedSession.token}` })
  const bearerIdentity = await auth.api.getSession({ headers: bearerHeaders })
  expect(bearerIdentity?.user.role).toBe('creator')
  expect(queries).toHaveLength(1)
  await database.update(user).set({ role: 'user' }).where(eq(user.id, identity.user.id))
  queries.length = 0
  expect(Schema.decodeUnknownSync(sessionIdentity)(await (await read()).json()).user.role).toBe(
    'user',
  )
  expect(queries).toHaveLength(1)
  await database.delete(session).where(eq(session.userId, identity.user.id))
  queries.length = 0
  expect((await (await read()).json()) === null).toBe(true)
  expect(queries).toHaveLength(1)
  expect(await auth.api.getSession({ headers: bearerHeaders })).toBeNull()
})

test('joined session reads isolate users and reject missing or expired tokens', async () => {
  await using d1Resource = await createMigratedD1Database()
  const database = Effect.runSync(withTestLayer(Database, DatabaseLayer(d1Resource.database)))

  const transport = Layer.succeed(EmailTransport, {
    send: () => Effect.succeed({ provider: 'cloudflare' as const, messageId: 'local-receipt' }),
  })

  const queries: Array<string> = []

  const auth = await Effect.runPromise(
    withTestLayer(Auth, authLayer(d1Resource.database, transport, queries)),
  )

  const now = Date.now()
  await database.insert(user).values([
    {
      id: 'session-owner',
      name: 'Session owner',
      email: 'owner@example.test',
      role: 'creator',
      username: 'session-owner',
      displayUsername: 'Session-Owner',
    },
    { id: 'other-user', name: 'Other user', email: 'other@example.test', role: 'admin' },
  ])
  await database.insert(session).values([
    {
      id: 'owner-session',
      userId: 'session-owner',
      token: 'owner-token',
      expiresAt: new Date(now + 7 * 24 * 60 * 60 * 1000),
      updatedAt: new Date(now),
      impersonatedBy: 'other-user',
    },
    {
      id: 'expired-session',
      userId: 'other-user',
      token: 'expired-token',
      expiresAt: new Date(now - 60_000),
      updatedAt: new Date(now),
    },
  ])

  const read = (token: string) =>
    auth.api.getSession({ headers: new Headers({ authorization: `Bearer ${token}` }) })

  queries.length = 0
  const identity = await read('owner-token')
  expect(identity?.user).toMatchObject({
    id: 'session-owner',
    role: 'creator',
    username: 'session-owner',
    displayUsername: 'Session-Owner',
  })
  expect(identity?.session).toMatchObject({
    id: 'owner-session',
    userId: 'session-owner',
    impersonatedBy: 'other-user',
  })
  expect(identity?.session.expiresAt).toBeInstanceOf(Date)
  expect(identity?.user.createdAt).toBeInstanceOf(Date)
  expect(queries).toHaveLength(1)
  queries.length = 0
  expect(await auth.api.getSession({ headers: new Headers() })).toBeNull()
  expect(queries).toHaveLength(0)
  expect(await read('missing-token')).toBeNull()
  expect(queries).toHaveLength(1)
  expect(await read('expired-token')).toBeNull()
  expect(
    await database.select().from(session).where(eq(session.id, 'expired-session')),
  ).toHaveLength(0)
  expect((await read('owner-token'))?.user.id).toBe('session-owner')
})
