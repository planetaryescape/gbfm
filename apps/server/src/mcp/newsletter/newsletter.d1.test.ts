import type { OAuthClientId } from '@gbfm/core/editorial-mcp'
import { eq, sql } from 'drizzle-orm'
import { Effect, Layer, Logger, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { emailDeliveryLogsTable, userEmailPreferencesTable } from '@/db/email.schema'
import { DatabaseLayer } from '@/db/layer'
import { newsletterSubscribersTable } from '@/db/newsletter.schema'
import { oauthConsent, oauthResource } from '@/db/oauth.schema'
import { makeMcpRoutes } from '@/http/editorial-mcp.routes'
import { AuthLive } from '@/lib/auth'
import { MdxServiceLayer } from '@/lib/mdx'
import { EditorialMcpConfig } from '@/mcp/editorial'
import { EditorialMcpSettings } from '@/mcp/model'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { RecordingEmailTransportLayer } from '@/services/email-transport.service'
import { PostServiceLayer } from '@/services/post.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { NewsletterMcpServiceLayer } from './service'
import { NewsletterToolkit, NewsletterToolHandlersLayer } from './toolkit'

const Envelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optional(Schema.Boolean),
    structuredContent: Schema.optional(Schema.Unknown),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) }),
    ),
  }),
})

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const logs: Array<unknown> = []

  const base = Layer.mergeAll(
    Layer.succeed(ConfigService, fixture.config),
    Layer.succeed(
      EditorialMcpConfig,
      Schema.decodeUnknownSync(EditorialMcpSettings)({
        readScope: 'posts:read',
        environment: 'local',
        resourceUrl: fixture.config.mcp.resourceUrl,
        frontendUrl: fixture.config.urls.frontend,
      }),
    ),
    MdxServiceLayer,
    UploadAssetServiceLayer,
    UnavailableObjectStoreClientLayer,
  ).pipe(Layer.provideMerge(DatabaseLayer(fixture.db.$client)))

  const services = Layer.mergeAll(
    base,
    NewsletterMcpServiceLayer.pipe(Layer.provide(base)),
    PostServiceLayer.pipe(Layer.provide(base)),
    EditorialOAuthLive.pipe(Layer.provide(base)),
    AuthLive.pipe(
      Layer.provide(EmailDeliveryLive.pipe(Layer.provide(RecordingEmailTransportLayer))),
      Layer.provide(base),
    ),
  )

  const app = HttpRouter.toWebHandler(
    makeMcpRoutes(NewsletterToolkit, NewsletterToolHandlersLayer).pipe(
      Layer.provide(services),
      Layer.provide(HttpServer.layerServices),
      Layer.provide(Logger.layer([Logger.make(({ message }) => logs.push(message))])),
    ),
    { disableLogger: true },
  )

  const rpc = (token: Redacted.Redacted, method: string, name: string, args: Schema.Json = {}) =>
    app.handler(
      new Request(fixture.config.mcp.resourceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': method,
          'mcp-name': name,
          authorization: `Bearer ${Redacted.value(token)}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params: {
            name,
            arguments: args,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )

  const issue = async (client: OAuthClientId, actor: string, scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (await fixture.exchange(client, await fixture.authorize(client, actor, scope))).json(),
    )

  const call = async (token: Redacted.Redacted, name: string, args: Schema.Json) => {
    const response = await rpc(token, 'tools/call', name, args)
    expect(response.status).toBe(200)

    return Schema.decodeUnknownSync(Envelope)(await response.json()).result
  }

  return {
    fixture,
    logs,
    rpc,
    issue,
    call,
    [Symbol.asyncDispose]: async () => {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

const scopes = 'newsletter:read newsletter:write admin:read catalogue:read offline_access'

const readName = 'get_newsletter_subscriber'

const writeName = 'subscribe_to_newsletter'

const unsubscribeName = 'unsubscribe_from_newsletter'

const endpoint = {
  environment: 'local',
  resourceUrl: 'https://editorial-test.localhost/mcp',
  frontendUrl: 'https://editorial-test.localhost',
}

test('newsletter scopes require explicit OAuth consent, admin eligibility and live grants', async () => {
  await using context = await setup()
  const { fixture, rpc, issue, call } = context
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  const client = await fixture.register(scopes)

  for (const actor of ['owner', 'other', 'reader']) {
    for (const scope of ['newsletter:read', 'newsletter:write']) {
      const denied = await fixture.request(
        `/oauth2/authorize?${fixture.authorizationQuery(client, scope)}`,
        undefined,
        actor,
      )

      expect(denied.status).toBe(403)
    }
  }

  expect(await fixture.db.$count(oauthConsent)).toBe(0)
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db
    .update(oauthResource)
    .set({ allowedScopes: JSON.stringify(['catalogue:read', 'offline_access']) })
  fixture.recreateAuth()

  const disabled = await fixture.request(
    `/oauth2/authorize?${fixture.authorizationQuery(client, 'newsletter:read')}`,
    undefined,
    'owner',
  )

  expect(disabled.status).toBe(302)

  const redirect = new URL(
    Schema.decodeUnknownSync(Schema.String)(disabled.headers.get('location')),
  )

  expect(redirect.searchParams.get('error')).toBe('invalid_scope')
  expect(redirect.searchParams.has('code')).toBe(false)

  expect(await fixture.db.$count(oauthConsent)).toBe(0)
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  fixture.recreateAuth()
  const reader = await issue(client, 'owner', 'newsletter:read offline_access')
  const writer = await issue(client, 'owner', 'newsletter:write offline_access')
  const neither = await issue(client, 'owner', 'admin:read catalogue:read offline_access')
  const both = await issue(client, 'owner', scopes)

  for (const [token, names] of [
    [reader.access_token, [readName]],
    [writer.access_token, [writeName, unsubscribeName]],
    [neither.access_token, []],
    [both.access_token, [readName, writeName, unsubscribeName]],
  ] as const) {
    const response = await rpc(token, 'tools/list', '')

    const tools = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
      }),
    )(await response.json())

    expect(tools.result.tools.map((tool) => tool.name).sort()).toEqual([...names].sort())
  }

  expect(
    await call(reader.access_token, writeName, {
      email: 'new@example.com',
      consentConfirmed: true,
    }),
  ).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('access_denied') }] })
  expect(
    await call(reader.access_token, unsubscribeName, { email: 'new@example.com' }),
  ).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('access_denied') }] })
  expect(await call(writer.access_token, readName, { email: 'new@example.com' })).toMatchObject({
    isError: true,
  })
  expect(await fixture.db.$count(newsletterSubscribersTable)).toBe(0)

  for (const update of [{ role: 'creator' }, { role: 'admin', banned: true }]) {
    await fixture.db.update(user).set(update).where(eq(user.id, 'owner'))

    for (const method of ['tools/list', 'tools/call']) {
      expect(
        (
          await rpc(both.access_token, method, writeName, {
            email: 'new@example.com',
            consentConfirmed: true,
          })
        ).status,
      ).toBe(401)
    }
  }

  await fixture.db.update(user).set({ role: 'admin', banned: false }).where(eq(user.id, 'owner'))
  await Effect.runPromise(fixture.service.disconnect(fixture.userId, client))
  expect(
    (await rpc(both.access_token, 'tools/call', readName, { email: 'new@example.com' })).status,
  ).toBe(401)
  expect(await fixture.db.$count(newsletterSubscribersTable)).toBe(0)
}, 30_000)

test('single email operations normalize, avoid duplicate writes and never expose tokens or send email', async () => {
  await using context = await setup()
  const { fixture, issue, call } = context
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  const client = await fixture.register(scopes)
  const token = (await issue(client, 'owner', scopes)).access_token
  await fixture.db.insert(newsletterSubscribersTable).values({
    email: 'private@example.com',
    name: 'PRIVATE_NAME',
    unsubscribeToken: 'PRIVATE_TOKEN',
  })
  expect((await call(token, readName, { email: ' New@Example.com ' })).structuredContent).toEqual({
    endpoint,
    email: 'new@example.com',
    status: 'not_subscribed',
  })
  const args = { email: ' New@Example.com ', consentConfirmed: true }
  const results = await Promise.all([call(token, writeName, args), call(token, writeName, args)])
  expect(
    results.filter(
      (result) =>
        Schema.decodeUnknownSync(Schema.Struct({ created: Schema.Boolean }))(
          result.structuredContent,
        ).created,
    ),
  ).toHaveLength(1)

  const original = await fixture.db
    .select()
    .from(newsletterSubscribersTable)
    .where(eq(newsletterSubscribersTable.email, 'new@example.com'))

  expect((await call(token, writeName, args)).structuredContent).toEqual({
    endpoint,
    email: 'new@example.com',
    status: 'subscribed',
    created: false,
    emailDelivery: 'not_requested',
  })
  expect(
    await fixture.db
      .select()
      .from(newsletterSubscribersTable)
      .where(eq(newsletterSubscribersTable.email, 'new@example.com')),
  ).toEqual(original)
  expect(await fixture.db.$count(newsletterSubscribersTable)).toBe(2)
  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(0)
  expect((await call(token, readName, { email: 'NEW@example.com' })).structuredContent).toEqual({
    endpoint,
    email: 'new@example.com',
    status: 'subscribed',
  })
  expect(JSON.stringify(results)).not.toMatch(/PRIVATE_|unsubscribeToken|private@example/)
  await fixture.db
    .update(newsletterSubscribersTable)
    .set({ unsubscribedAt: new Date(1) })
    .where(eq(newsletterSubscribersTable.email, 'new@example.com'))

  const optedOut = await fixture.db
    .select()
    .from(newsletterSubscribersTable)
    .where(eq(newsletterSubscribersTable.email, 'new@example.com'))

  expect((await call(token, writeName, args)).structuredContent).toEqual({
    endpoint,
    email: 'new@example.com',
    status: 'unsubscribed',
    created: false,
    emailDelivery: 'not_requested',
  })
  expect(
    await fixture.db
      .select()
      .from(newsletterSubscribersTable)
      .where(eq(newsletterSubscribersTable.email, 'new@example.com')),
  ).toEqual(optedOut)

  for (const args of [
    {},
    { email: 'a@example.com' },
    { email: ['a@example.com', 'b@example.com'], consentConfirmed: true },
    { email: 'a@example.com,b@example.com', consentConfirmed: true },
    { email: 'a@example.com\nbcc: b@example.com', consentConfirmed: true },
    { email: 'a@example.com', consentConfirmed: false },
    { email: 'a@example.com', consentConfirmed: true, override: true },
    { email: `${'a'.repeat(255)}@example.com`, consentConfirmed: true },
  ]) {
    expect(await call(token, writeName, args)).toMatchObject({ isError: true })
  }

  expect(await fixture.db.$count(newsletterSubscribersTable)).toBe(2)

  const linked = await call(token, writeName, {
    email: 'reader@example.com',
    consentConfirmed: true,
  })

  expect(linked.structuredContent).toEqual({
    endpoint,
    email: 'reader@example.com',
    status: 'subscribed',
    created: true,
    emailDelivery: 'not_requested',
  })
  expect(
    await fixture.db
      .select({
        userId: newsletterSubscribersTable.userId,
        source: newsletterSubscribersTable.source,
      })
      .from(newsletterSubscribersTable)
      .where(eq(newsletterSubscribersTable.email, 'reader@example.com')),
  ).toEqual([{ userId: 'reader', source: 'admin_mcp' }])
  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(0)
}, 30_000)

test('newsletter unsubscribe is guarded, idempotent, propagates linked opt-out and never sends email', async () => {
  await using context = await setup()
  const { fixture, issue, call } = context
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  const client = await fixture.register(scopes)
  const token = (await issue(client, 'owner', scopes)).access_token
  await fixture.db.update(user).set({ email: 'person@example.com' }).where(eq(user.id, 'other'))
  await fixture.db.insert(newsletterSubscribersTable).values([
    {
      email: 'person@example.com',
      userId: 'other',
      name: 'PRIVATE_NAME',
      unsubscribeToken: 'PRIVATE_TOKEN',
    },
    { email: 'anonymous@example.com', name: 'ANON_NAME', unsubscribeToken: 'ANON_TOKEN' },
    { email: 'suppressed@example.com' },
  ])
  await fixture.db.insert(emailDeliveryLogsTable).values({
    recipientEmail: 'suppressed@example.com',
    failureCategory: 'recipient-suppressed',
    emailType: 'SYSTEM',
    templateName: 'test',
    subject: 'PRIVATE_SUBJECT',
  })

  const first = await call(token, unsubscribeName, { email: ' Person@Example.com ' })
  expect(first.structuredContent).toEqual({
    endpoint,
    email: 'person@example.com',
    status: 'unsubscribed',
    changed: true,
    emailDelivery: 'not_requested',
  })

  const [firstRow] = await fixture.db
    .select()
    .from(newsletterSubscribersTable)
    .where(eq(newsletterSubscribersTable.email, 'person@example.com'))

  const firstUnsubscribedAt = firstRow?.unsubscribedAt
  expect(firstUnsubscribedAt).toBeInstanceOf(Date)
  expect(await fixture.db.select().from(userEmailPreferencesTable)).toMatchObject([
    {
      userId: 'other',
      globalUnsubscribe: true,
      mixReleaseEnabled: false,
      promotionalEnabled: false,
      systemEnabled: false,
    },
  ])
  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(1)
  expect(JSON.stringify(first)).not.toMatch(/PRIVATE_|unsubscribeToken|token/)
  expect(JSON.stringify(context.logs)).not.toMatch(/person@example|PRIVATE_/)

  const repeat = await call(token, unsubscribeName, { email: 'PERSON@example.com' })
  expect(repeat.structuredContent).toEqual({
    endpoint,
    email: 'person@example.com',
    status: 'unsubscribed',
    changed: false,
    emailDelivery: 'not_requested',
  })
  expect(
    (
      await fixture.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'person@example.com'))
    )[0]?.unsubscribedAt,
  ).toEqual(firstUnsubscribedAt)

  await fixture.db
    .update(userEmailPreferencesTable)
    .set({
      globalUnsubscribe: false,
      mixReleaseEnabled: true,
      promotionalEnabled: true,
      systemEnabled: true,
    })
    .where(eq(userEmailPreferencesTable.userId, 'other'))
  const repaired = await call(token, unsubscribeName, { email: 'person@example.com' })
  expect(repaired.structuredContent).toMatchObject({
    status: 'unsubscribed',
    changed: false,
    emailDelivery: 'not_requested',
  })
  expect((await fixture.db.select().from(userEmailPreferencesTable))[0]?.globalUnsubscribe).toBe(
    true,
  )
  expect(
    (
      await fixture.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'person@example.com'))
    )[0]?.unsubscribedAt,
  ).toEqual(firstUnsubscribedAt)

  expect(
    (await call(token, unsubscribeName, { email: 'anonymous@example.com' })).structuredContent,
  ).toEqual({
    endpoint,
    email: 'anonymous@example.com',
    status: 'unsubscribed',
    changed: true,
    emailDelivery: 'not_requested',
  })
  expect(await fixture.db.select().from(userEmailPreferencesTable)).toHaveLength(1)
  expect(
    (await call(token, unsubscribeName, { email: 'missing@example.com' })).structuredContent,
  ).toEqual({
    endpoint,
    email: 'missing@example.com',
    status: 'not_subscribed',
    changed: false,
    emailDelivery: 'not_requested',
  })
  expect(
    (await call(token, unsubscribeName, { email: 'suppressed@example.com' })).structuredContent,
  ).toEqual({
    endpoint,
    email: 'suppressed@example.com',
    status: 'suppressed',
    changed: true,
    emailDelivery: 'not_requested',
  })
  expect(await fixture.db.$count(newsletterSubscribersTable)).toBe(3)

  for (const args of [
    {},
    { email: ['a@example.com', 'b@example.com'] },
    { email: 'a@example.com\nbcc: b@example.com' },
    { email: 'a@example.com', override: true },
    { email: 'a@example.com', consentConfirmed: true },
  ])
    expect(await call(token, unsubscribeName, args)).toMatchObject({ isError: true })

  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(1)
}, 30_000)

test('concurrent newsletter unsubscribe transitions once and retries preference failures without overwriting opt-out', async () => {
  await using context = await setup()
  const { fixture, issue, call } = context
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  const client = await fixture.register(scopes)
  const token = (await issue(client, 'owner', scopes)).access_token
  await fixture.db.update(user).set({ email: 'retry@example.com' }).where(eq(user.id, 'other'))
  await fixture.db
    .update(user)
    .set({ email: 'insert-retry@example.com' })
    .where(eq(user.id, 'reader'))
  await fixture.db.insert(newsletterSubscribersTable).values([
    { email: 'retry@example.com', userId: 'other', unsubscribeToken: 'PRIVATE_TOKEN' },
    {
      email: 'insert-retry@example.com',
      userId: 'reader',
      unsubscribeToken: 'PRIVATE_INSERT_TOKEN',
    },
  ])

  const concurrent = await Promise.all(
    Array.from({ length: 4 }, () => call(token, unsubscribeName, { email: 'retry@example.com' })),
  )

  const changed = concurrent.filter(
    (result) =>
      Schema.decodeUnknownSync(Schema.Struct({ changed: Schema.Boolean }))(result.structuredContent)
        .changed,
  )

  expect(changed).toHaveLength(1)

  for (const result of concurrent)
    expect(result.structuredContent).toMatchObject({ status: 'unsubscribed' })

  const [row] = await fixture.db
    .select()
    .from(newsletterSubscribersTable)
    .where(eq(newsletterSubscribersTable.email, 'retry@example.com'))

  expect(row?.unsubscribedAt).toBeInstanceOf(Date)
  expect(await fixture.db.select().from(userEmailPreferencesTable)).toMatchObject([
    { userId: 'other', globalUnsubscribe: true },
  ])

  for (const operation of ['UPDATE', 'INSERT'] as const) {
    const email = operation === 'UPDATE' ? 'retry@example.com' : 'insert-retry@example.com'
    const userId = operation === 'UPDATE' ? 'other' : 'reader'

    if (operation === 'UPDATE') {
      await fixture.db
        .update(userEmailPreferencesTable)
        .set({
          globalUnsubscribe: false,
          mixReleaseEnabled: true,
          promotionalEnabled: true,
          systemEnabled: true,
        })
        .where(eq(userEmailPreferencesTable.userId, userId))
    }

    await fixture.db.run(
      sql.raw(
        `CREATE TRIGGER reject_preferences BEFORE ${operation} ON user_email_preferences BEGIN SELECT RAISE(ABORT, 'fixture preferences failure'); END`,
      ),
    )
    const failed = await call(token, unsubscribeName, { email })
    expect(failed).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('unavailable') }],
    })
    expect(JSON.stringify(failed)).not.toMatch(/SQL|reject_preferences|fixture|PRIVATE_/)

    const failedRow = (
      await fixture.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, email))
    )[0]

    expect(failedRow?.unsubscribedAt).toBeInstanceOf(Date)
    await fixture.db.run(sql.raw('DROP TRIGGER reject_preferences'))
    const repaired = await call(token, unsubscribeName, { email })
    expect(repaired.structuredContent).toMatchObject({
      status: 'unsubscribed',
      changed: false,
      emailDelivery: 'not_requested',
    })

    const [preferences] = await fixture.db
      .select()
      .from(userEmailPreferencesTable)
      .where(eq(userEmailPreferencesTable.userId, userId))

    expect(preferences).toMatchObject({
      globalUnsubscribe: true,
      mixReleaseEnabled: false,
      promotionalEnabled: false,
      systemEnabled: false,
    })

    const repairedRow = (
      await fixture.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, email))
    )[0]

    expect(repairedRow?.unsubscribedAt).toEqual(failedRow?.unsubscribedAt)
  }

  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(0)
  expect(JSON.stringify(context.logs)).not.toMatch(/PRIVATE_|retry@example|insert-retry@example/)
}, 30_000)

test('opt-outs and known delivery suppressions block new writes and existing rows are immutable', async () => {
  await using context = await setup()
  const { fixture, issue, call } = context
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  const client = await fixture.register(scopes)
  const token = (await issue(client, 'owner', scopes)).access_token
  await fixture.db.insert(newsletterSubscribersTable).values({
    email: 'out@example.com',
    unsubscribedAt: new Date(1),
    unsubscribeToken: 'PRIVATE_TOKEN',
  })
  await fixture.db.update(user).set({ email: 'global@example.com' }).where(eq(user.id, 'other'))
  await fixture.db
    .insert(userEmailPreferencesTable)
    .values({ userId: 'other', globalUnsubscribe: true })
  await fixture.db.insert(newsletterSubscribersTable).values({
    email: 'linked@example.com',
    userId: 'other',
  })
  await fixture.db.insert(emailDeliveryLogsTable).values([
    {
      recipientEmail: 'suppressed@example.com',
      failureCategory: 'recipient-suppressed',
      emailType: 'SYSTEM',
      templateName: 'test',
      subject: 'PRIVATE_SUBJECT',
    },
    {
      recipientEmail: 'bounce@example.com',
      bouncedAt: new Date(1),
      emailType: 'SYSTEM',
      templateName: 'test',
      subject: 'PRIVATE_SUBJECT',
    },
    {
      recipientEmail: 'complaint@example.com',
      complainedAt: new Date(1),
      emailType: 'SYSTEM',
      templateName: 'test',
      subject: 'PRIVATE_SUBJECT',
    },
  ])
  const before = await fixture.db.select().from(newsletterSubscribersTable)

  for (const email of ['out', 'global', 'linked', 'suppressed', 'bounce', 'complaint']) {
    const status = ['out', 'global', 'linked'].includes(email) ? 'unsubscribed' : 'suppressed'

    const result = await call(token, writeName, {
      email: `${email}@example.com`,
      consentConfirmed: true,
    })

    expect(result.structuredContent).toEqual({
      endpoint,
      email: `${email}@example.com`,
      status,
      created: false,
      emailDelivery: 'not_requested',
    })
  }

  await fixture.db
    .update(userEmailPreferencesTable)
    .set({ globalUnsubscribe: false, promotionalEnabled: false })
  expect(
    (await call(token, writeName, { email: 'global@example.com', consentConfirmed: true }))
      .structuredContent,
  ).toMatchObject({ status: 'unsubscribed', created: false })
  expect(await fixture.db.select().from(newsletterSubscribersTable)).toEqual(before)
  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(3)
  context.logs.length = 0
  await fixture.db.$client.prepare('DROP TABLE email_delivery_logs').run()

  const failed = await call(token, writeName, {
    email: 'failure@example.com',
    consentConfirmed: true,
  })

  expect(failed).toMatchObject({
    isError: true,
    content: [{ text: expect.stringContaining('unavailable') }],
  })
  expect(JSON.stringify(failed)).not.toMatch(/SQL|email_delivery_logs|PRIVATE_/)
  expect(JSON.stringify(context.logs)).not.toMatch(/@example|PRIVATE_/)
  expect(await fixture.db.select().from(newsletterSubscribersTable)).toEqual(before)
}, 30_000)
