import { eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import { featuredMixTable } from '@/db/featured-mix.schema'
import { oauthResource } from '@/db/oauth.schema'
import { ConfigService } from '@/services/config.service'
import { makeRecordingEmailTransport } from '@/services/email-transport.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

import { FeaturedMixSettingsResult, SetFeaturedMixResult } from './contracts'

const ToolList = Schema.Struct({
  result: Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
})

const SettingsEnvelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(FeaturedMixSettingsResult),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const SetEnvelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(SetFeaturedMixResult),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

test('production OAuth composition gates featured selection to live admins while listeners cannot consent', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'featured:read featured:write offline_access'
  const client = await fixture.register(scopes)
  const email = makeRecordingEmailTransport()

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  await fixture.db.insert(audioTable).values([
    {
      id: 'mix-a',
      slug: 'mix-a',
      title: 'Mix A',
      type: 'mix',
      url: 'https://media.test/a.mp3',
      content: 'SECRET_A',
      draft: false,
    },
    {
      id: 'mix-b',
      slug: 'mix-b',
      title: 'Mix B',
      type: 'mix',
      url: 'https://media.test/b.mp3',
      content: 'SECRET_B',
      draft: false,
    },
    {
      id: 'mix-draft',
      slug: 'mix-draft',
      title: 'Draft Mix',
      type: 'mix',
      url: 'https://media.test/draft.mp3',
      content: 'SECRET_DRAFT',
      draft: true,
    },
    {
      id: 'track-a',
      slug: 'track-a',
      title: 'Track A',
      type: 'track',
      url: 'https://media.test/track.mp3',
      content: 'SECRET_TRACK',
      draft: false,
    },
  ])

  for (const actor of ['owner', 'reader']) {
    const denied = await fixture.request(
      `/oauth2/authorize?${fixture.authorizationQuery(client, 'featured:read offline_access')}`,
      undefined,
      actor,
    )

    expect(denied.status).toBe(403)
  }

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))

  const issue = async (granted: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(client, await fixture.authorize(client, 'other', granted))
      ).json(),
    ).access_token

  const readToken = await issue('featured:read offline_access')
  const writeToken = await issue('featured:write offline_access')
  const bothToken = await issue(scopes)

  const app = createTestWebHandler(
    fixture.db.$client,
    email.layer,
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

  try {
    const rpc = (token: Redacted.Redacted, method: string, name?: string, args: Schema.Json = {}) =>
      app.handler(
        new Request(fixture.config.mcp.resourceUrl, {
          method: 'POST',
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': method,
            'mcp-name': name ?? '',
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

    const featuredNames = async (token: Redacted.Redacted) =>
      Schema.decodeUnknownSync(ToolList)(await (await rpc(token, 'tools/list')).json())
        .result.tools.map((tool) => tool.name)
        .filter((name) => name.endsWith('_featured_mix'))
        .toSorted()

    expect(await featuredNames(readToken)).toEqual(['get_featured_mix'])
    expect(await featuredNames(writeToken)).toEqual(['set_featured_mix'])
    expect(await featuredNames(bothToken)).toEqual(['get_featured_mix', 'set_featured_mix'])

    const initial = Schema.decodeUnknownSync(SettingsEnvelope)(
      await (await rpc(readToken, 'tools/call', 'get_featured_mix')).json(),
    ).result

    expect(initial.isError).not.toBe(true)
    expect(initial.structuredContent).toMatchObject({
      mixId: null,
      unavailableTitle: null,
    })
    expect(initial.structuredContent?.mixes.map((mix) => mix.id).toSorted()).toEqual([
      'mix-a',
      'mix-b',
    ])
    expect(JSON.stringify(initial)).not.toMatch(/SECRET|mix-draft|track-a/)

    const set = Schema.decodeUnknownSync(SetEnvelope)(
      await (await rpc(writeToken, 'tools/call', 'set_featured_mix', { mixId: 'mix-a' })).json(),
    ).result

    expect(set.isError).not.toBe(true)
    expect(set.structuredContent).toMatchObject({ mixId: 'mix-a' })
    expect(await fixture.db.select().from(featuredMixTable)).toEqual([
      { slot: 1, audioId: 'mix-a' },
    ])

    const readBack = Schema.decodeUnknownSync(SettingsEnvelope)(
      await (await rpc(readToken, 'tools/call', 'get_featured_mix')).json(),
    ).result

    expect(readBack.structuredContent?.mixId).toBe('mix-a')

    const invalid = Schema.decodeUnknownSync(SetEnvelope)(
      await (
        await rpc(writeToken, 'tools/call', 'set_featured_mix', { mixId: 'mix-draft' })
      ).json(),
    ).result

    expect(invalid).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('invalid_input') }],
    })
    expect(await fixture.db.select().from(featuredMixTable)).toEqual([
      { slot: 1, audioId: 'mix-a' },
    ])

    const cleared = Schema.decodeUnknownSync(SetEnvelope)(
      await (await rpc(bothToken, 'tools/call', 'set_featured_mix', { mixId: null })).json(),
    ).result

    expect(cleared.isError).not.toBe(true)
    expect(cleared.structuredContent).toMatchObject({ mixId: null })
    expect(await fixture.db.select().from(featuredMixTable)).toEqual([])

    await fixture.db.update(user).set({ role: 'editor' }).where(eq(user.id, 'other'))
    expect((await rpc(readToken, 'tools/list')).status).toBe(401)
  } finally {
    await app.dispose()
  }
}, 30_000)
