import { eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { emailDeliveryLogsTable } from '@/db/email.schema'
import { savedMixesTable } from '@/db/listening.schema'
import { oauthResource } from '@/db/oauth.schema'
import { SavedMixesCommandResult } from '@/mcp/listening/contracts'
import { canonicalJson } from '@/mcp/operations/persistence'
import { ConfigService } from '@/services/config.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

const ToolList = Schema.Struct({
  result: Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
})

const ToolResult = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(Schema.Json),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const resultOf = (body: Schema.Json | null) => Schema.decodeUnknownSync(ToolResult)(body).result

const errorText = (body: Schema.Json | null) => {
  const result = resultOf(body)

  expect(result.isError).toBe(true)

  return result.content.flatMap((item) => (item.text === undefined ? [] : [item.text])).join(' ')
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const scopes = 'listening:read listening:write offline_access'
  const client = await fixture.register(scopes)

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const issue = async (scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(client, await fixture.authorize(client, 'reader', scope))
      ).json(),
    ).access_token

  const full = await issue(scopes)
  const readOnly = await issue('listening:read offline_access')
  const writeOnly = await issue('listening:write offline_access')

  const app = createTestWebHandler(
    fixture.database,
    undefined,
    undefined,
    undefined,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
  )

  const wireBody = (method: string, name: string, args: Schema.Json) =>
    JSON.stringify({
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
    })

  const rpc = async (
    token: Redacted.Redacted,
    method: string,
    name = '',
    args: Schema.Json = {},
  ) => {
    const response = await app.handler(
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
        body: wireBody(method, name, args),
      }),
    )

    const text = await response.text()

    return {
      status: response.status,
      text,
      body:
        text.length === 0
          ? null
          : Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text),
    }
  }

  const listTools = async (token: Redacted.Redacted) => {
    const response = await rpc(token, 'tools/list')

    expect(response.status).toBe(200)

    return Schema.decodeUnknownSync(ToolList)(response.body).result.tools.map((tool) => tool.name)
  }

  const call = (token: Redacted.Redacted, args: Schema.Json) =>
    rpc(token, 'tools/call', 'save_mixes', args)

  const receiptCount = async () =>
    (
      await fixture.database.prepare('SELECT count(*) AS receipts FROM mcp_operations').first<{
        receipts: number
      }>()
    )?.receipts ?? -1

  return {
    fixture,
    full,
    readOnly,
    writeOnly,
    rpc,
    wireBody,
    listTools,
    call,
    receiptCount,
    async [Symbol.asyncDispose]() {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

test('production registry save_mixes enforces scopes, accepts bounded large batches, replays and rejects changed or oversized intents', async () => {
  await using h = await setup()
  const { fixture } = h

  const batchItems = Array.from({ length: 200 }, (_, index) => ({
    url: `https://soundcloud.com/bulk-listener-${String(index).padStart(3, '0')}/mix-${String(index).padStart(3, '0')}`,
    title: `Private batch title ${String(index).padStart(3, '0')} ${'x'.repeat(64)}`,
  }))

  const requestId = crypto.randomUUID()
  const args = { requestId, items: batchItems }
  const bodyBytes = new TextEncoder().encode(JSON.stringify(args)).byteLength

  expect(bodyBytes).toBeGreaterThan(16 * 1024)
  expect(bodyBytes).toBeLessThan(256 * 1024)
  await expect(h.listTools(h.full)).resolves.toContain('save_mixes')
  await expect(h.listTools(h.readOnly)).resolves.not.toContain('save_mixes')
  await expect(h.listTools(h.writeOnly)).resolves.not.toContain('save_mixes')

  const deniedArgs = {
    requestId: crypto.randomUUID(),
    items: [{ url: 'https://soundcloud.com/bulk-listener/denied', title: 'Denied batch' }],
  }

  for (const token of [h.readOnly, h.writeOnly]) {
    const denied = await h.call(token, deniedArgs)

    expect(denied.status).toBe(200)
    expect(errorText(denied.body)).toContain('access_denied')
  }

  expect(await fixture.db.select().from(savedMixesTable)).toEqual([])
  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(0)

  const accepted = await h.call(h.full, args)

  expect(accepted.status).toBe(200)
  const acceptedResult = resultOf(accepted.body)

  expect(acceptedResult.isError).not.toBe(true)
  expect(
    Schema.decodeUnknownSync(SavedMixesCommandResult)(acceptedResult.structuredContent),
  ).toEqual({ accepted: 200, unique: 200, duplicates: 0 })

  const rows = await fixture.db
    .select()
    .from(savedMixesTable)
    .where(eq(savedMixesTable.userId, 'reader'))

  expect(rows).toHaveLength(200)
  expect(rows.find((row) => row.url.endsWith('/mix-000'))).toMatchObject({
    title: `Private batch title 000 ${'x'.repeat(64)}`,
    notes: '',
    status: 'to-listen',
    published: false,
    revision: 1,
  })

  expect(await h.receiptCount()).toBe(1)
  expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(0)

  const replayed = await h.call(h.full, args)

  expect(replayed.status).toBe(200)
  expect(resultOf(replayed.body).structuredContent).toEqual(acceptedResult.structuredContent)
  expect(
    await fixture.db.select().from(savedMixesTable).where(eq(savedMixesTable.userId, 'reader')),
  ).toHaveLength(200)
  expect(await h.receiptCount()).toBe(1)

  const changedItems = batchItems.map((item, index) =>
    index === 0 ? { ...item, title: 'Changed intent title' } : item,
  )

  const changed = await h.call(h.full, { requestId, items: changedItems })

  expect(changed.status).toBe(200)
  expect(errorText(changed.body)).toContain('conflict')
  expect(
    await fixture.db.select().from(savedMixesTable).where(eq(savedMixesTable.userId, 'reader')),
  ).toHaveLength(200)
  expect(await h.receiptCount()).toBe(1)

  const tooMany = await h.call(h.full, {
    requestId: crypto.randomUUID(),
    items: Array.from({ length: 201 }, (_, index) => ({
      url: `https://soundcloud.com/bulk-listener-too-many/mix-${index}`,
      title: `Too many ${index}`,
    })),
  })

  expect(tooMany.status).toBe(200)
  expect(resultOf(tooMany.body).isError).toBe(true)
  expect(
    await fixture.db.select().from(savedMixesTable).where(eq(savedMixesTable.userId, 'reader')),
  ).toHaveLength(200)
  expect(await h.receiptCount()).toBe(1)

  const oversizeBatch = Array.from({ length: 200 }, (_, index) => ({
    url: `https://soundcloud.com/${String(index).padStart(3, '0')}${'a'.repeat(197)}/${'b'.repeat(200)}`,
    title: '€'.repeat(300),
  }))

  const oversize = await h.call(h.full, {
    requestId: crypto.randomUUID(),
    items: oversizeBatch,
  })

  expect(oversize.status).toBe(413)
  expect(oversize.text).toBe('')
  expect(
    await fixture.db.select().from(savedMixesTable).where(eq(savedMixesTable.userId, 'reader')),
  ).toHaveLength(200)
  expect(await h.receiptCount()).toBe(1)

  const longSlug = 'a'.repeat(200)
  const longSecondSlug = 'b'.repeat(200)
  const mixcloudInputUrl = `https://mixcloud.com/${longSlug}/${longSecondSlug}`
  const mixcloudCanonicalUrl = `https://www.mixcloud.com/${longSlug}/${longSecondSlug}/`
  const storeBoundTitle = '€'.repeat(288)

  const storeBoundItems = Array.from({ length: 200 }, () => ({
    url: mixcloudInputUrl,
    title: storeBoundTitle,
  }))

  const storeBoundArgs = { requestId: crypto.randomUUID(), items: storeBoundItems }

  const wireBytes = new TextEncoder().encode(
    h.wireBody('tools/call', 'save_mixes', storeBoundArgs),
  ).byteLength

  const normalizedBytes = new TextEncoder().encode(
    canonicalJson({
      items: storeBoundItems.map(() => ({
        url: mixcloudCanonicalUrl,
        title: storeBoundTitle,
      })),
    }),
  ).byteLength

  expect(wireBytes).toBeLessThanOrEqual(256 * 1024)
  expect(normalizedBytes).toBeGreaterThan(256 * 1024)

  const storeBound = await h.call(h.full, storeBoundArgs)

  expect(storeBound.status).toBe(200)
  expect(errorText(storeBound.body)).toContain('invalid_input')
  expect(
    await fixture.db.select().from(savedMixesTable).where(eq(savedMixesTable.userId, 'reader')),
  ).toHaveLength(200)
  expect(
    await fixture.db
      .select()
      .from(savedMixesTable)
      .where(eq(savedMixesTable.url, mixcloudCanonicalUrl)),
  ).toEqual([])
  expect(await h.receiptCount()).toBe(1)
}, 30_000)
