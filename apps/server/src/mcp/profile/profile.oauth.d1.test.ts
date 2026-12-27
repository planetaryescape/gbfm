import { eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user, userSocialLinks } from '@/db/auth.schema'
import { userEmailPreferencesTable } from '@/db/email.schema'
import { oauthResource } from '@/db/oauth.schema'
import { ConfigService } from '@/services/config.service'
import { makeRecordingEmailTransport } from '@/services/email-transport.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

import { MyEmailPreferencesResult, MyProfileResult, MySocialLinksResult } from './contracts'

const ToolList = Schema.Struct({
  result: Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
})

const ProfileEnvelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(MyProfileResult),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const PreferencesEnvelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(MyEmailPreferencesResult),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const SocialLinksEnvelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(MySocialLinksResult),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

test('production OAuth composition lets a listener use only own profile scopes', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'profile:read profile:write offline_access'
  const client = await fixture.register(scopes)
  const email = makeRecordingEmailTransport()

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  await fixture.db
    .update(user)
    .set({ username: 'listener', bio: 'Listener bio' })
    .where(eq(user.id, 'reader'))
  await fixture.db.insert(userSocialLinks).values({
    userId: 'reader',
    platform: 'bandcamp',
    url: 'https://bandcamp.test/listener',
    position: 0,
  })
  await fixture.db.insert(userEmailPreferencesTable).values({
    userId: 'reader',
    mixReleaseEnabled: true,
    promotionalEnabled: false,
    systemEnabled: true,
    globalUnsubscribe: false,
    unsubscribeToken: 'SYNTHETIC_LISTENER_TOKEN',
  })

  const issue = async (userId: string, granted: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(client, await fixture.authorize(client, userId, granted))
      ).json(),
    ).access_token

  const readToken = await issue('reader', 'profile:read offline_access')
  const writeToken = await issue('reader', 'profile:write offline_access')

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

    const names = async (token: Redacted.Redacted) =>
      Schema.decodeUnknownSync(ToolList)(await (await rpc(token, 'tools/list')).json())
        .result.tools.map((tool) => tool.name)
        .filter((name) => name.includes('_my_'))
        .toSorted()

    expect(await names(readToken)).toEqual([
      'get_my_email_preferences',
      'get_my_profile',
      'get_my_social_links',
    ])
    expect(await names(writeToken)).toEqual([
      'replace_my_social_links',
      'update_my_email_preferences',
      'update_my_profile',
    ])

    const profile = Schema.decodeUnknownSync(ProfileEnvelope)(
      await (await rpc(readToken, 'tools/call', 'get_my_profile')).json(),
    ).result

    expect(profile.isError).not.toBe(true)
    expect(profile.structuredContent?.profile).toMatchObject({
      id: 'reader',
      email: 'reader@example.com',
      username: 'listener',
      bio: 'Listener bio',
      socialLinks: [{ platform: 'bandcamp', url: 'https://bandcamp.test/listener', position: 0 }],
    })
    expect(JSON.stringify(profile)).not.toMatch(
      /SYNTHETIC_LISTENER_TOKEN|unsubscribeToken|owner@example\.com|role|banned/,
    )

    const preferences = Schema.decodeUnknownSync(PreferencesEnvelope)(
      await (await rpc(readToken, 'tools/call', 'get_my_email_preferences')).json(),
    ).result

    expect(preferences.structuredContent?.preferences).toMatchObject({
      mixReleaseEnabled: true,
      promotionalEnabled: false,
      systemEnabled: true,
      globalUnsubscribe: false,
    })
    expect(JSON.stringify(preferences)).not.toContain('SYNTHETIC_LISTENER_TOKEN')

    const updated = Schema.decodeUnknownSync(ProfileEnvelope)(
      await (
        await rpc(writeToken, 'tools/call', 'update_my_profile', {
          bio: 'Updated listener bio',
        })
      ).json(),
    ).result

    expect(updated.isError).not.toBe(true)
    expect(updated.structuredContent?.profile.bio).toBe('Updated listener bio')

    const social = Schema.decodeUnknownSync(SocialLinksEnvelope)(
      await (
        await rpc(writeToken, 'tools/call', 'replace_my_social_links', {
          links: [{ platform: 'tiktok', url: 'https://tiktok.test/listener', position: 0 }],
        })
      ).json(),
    ).result

    expect(social.isError).not.toBe(true)
    expect(social.structuredContent?.socialLinks).toEqual([
      { platform: 'tiktok', url: 'https://tiktok.test/listener', position: 0 },
    ])

    const preferenceUpdate = Schema.decodeUnknownSync(PreferencesEnvelope)(
      await (
        await rpc(writeToken, 'tools/call', 'update_my_email_preferences', {
          promotionalEnabled: true,
          globalUnsubscribe: false,
        })
      ).json(),
    ).result

    expect(preferenceUpdate.isError).not.toBe(true)
    expect(preferenceUpdate.structuredContent?.preferences.promotionalEnabled).toBe(true)

    const readBack = Schema.decodeUnknownSync(ProfileEnvelope)(
      await (await rpc(readToken, 'tools/call', 'get_my_profile')).json(),
    ).result

    expect(readBack.structuredContent?.profile.bio).toBe('Updated listener bio')
    expect(readBack.structuredContent?.profile.socialLinks[0]?.platform).toBe('tiktok')
    expect(
      await fixture.db.select({ bio: user.bio }).from(user).where(eq(user.id, 'reader')),
    ).toEqual([{ bio: 'Updated listener bio' }])

    const deniedWrite = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.optionalKey(Schema.Boolean),
          content: Schema.Array(
            Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
          ),
        }),
      }),
    )(
      await (await rpc(readToken, 'tools/call', 'update_my_profile', { bio: 'Forbidden' })).json(),
    ).result

    expect(deniedWrite).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('access_denied') }],
    })
  } finally {
    await app.dispose()
  }
}, 30_000)
