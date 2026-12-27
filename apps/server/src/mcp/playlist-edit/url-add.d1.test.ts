import { eq } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import {
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthAccessToken, oauthResource } from '@/db/oauth.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { MusicCoverImageFetcher } from '@/services/canonical-music-identity/artwork-delivery'
import { ConfigService } from '@/services/config.service'
import {
  MusicLinkScraperService,
  type MusicScrapeInput,
} from '@/services/music-link-scraper.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

import { PlaylistUrlAddResult } from './contracts'

const Envelope = Schema.Struct({
  result: Schema.optionalKey(
    Schema.Struct({
      isError: Schema.optionalKey(Schema.Boolean),
      structuredContent: Schema.optionalKey(Schema.Unknown),
      tools: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
      content: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
        ),
      ),
    }),
  ),
  error: Schema.optionalKey(Schema.Unknown),
})

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `00000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const failureCode = (body: typeof Envelope.Type | undefined) => {
  expect(body?.result?.isError).toBe(true)

  return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ code: Schema.String })))(
    body?.result?.content?.[0]?.text ?? '',
  ).code
}

test('synchronous guarded URL add reuses safe track import, replay, conflict, scope and revocation seams', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await seedMusicLookups(db)

  const scopes = [
    'catalogue:read',
    'catalogue:write',
    'catalogue:import',
    'providers:read',
    'playlists:write',
    'offline_access',
  ]

  await db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes) })
  const client = await fixture.register(scopes.join(' '))

  const grant = async (clientId: typeof client, scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(
          clientId,
          await fixture.authorize(clientId, 'owner', `${scope} offline_access`),
        )
      ).json(),
    ).access_token

  const token = await grant(
    client,
    'catalogue:read catalogue:write catalogue:import providers:read playlists:write',
  )

  const scrapeInputs: Array<MusicScrapeInput> = []
  let artworkFetches = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: (input) =>
      Effect.sync(() => {
        scrapeInputs.push(input)

        return {
          links: [],
          entityMeta: {
            title: 'Controlled track',
            artistName: 'Controlled Artist',
            type: 'song' as const,
          },
        }
      }),
    discoverCrossPlatformLinks: () => Effect.succeed({ links: [] }),
  })

  const app = createTestWebHandler(
    fixture.database,
    undefined,
    UnavailableObjectStoreClientLayer,
    Layer.succeed(MusicCoverImageFetcher, async () => {
      artworkFetches += 1

      return new Response(null, { status: 500 })
    }),
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
    undefined,
    undefined,
    {
      musicLinkScraper: scraper,
    },
  )

  try {
    const rpc = async (
      name: string,
      args: Schema.Json,
      authToken = token,
      method: 'tools/call' | 'tools/list' = 'tools/call',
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
            authorization: `Bearer ${Redacted.value(authToken)}`,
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

      const text = await response.text()

      const payload =
        text.startsWith('event:') || text.startsWith('data:')
          ? text
              .split('\n')
              .find((line) => line.startsWith('data:'))
              ?.slice(5)
          : text

      return {
        status: response.status,
        body: payload
          ? Schema.decodeUnknownSync(Schema.fromJsonString(Envelope))(payload)
          : undefined,
      }
    }

    const result = (body: typeof Envelope.Type | undefined) => {
      expect(body?.error).toBeUndefined()
      expect(body?.result?.isError).not.toBe(true)

      return body?.result?.structuredContent
    }

    const adminTools = ((await rpc('', {}, token, 'tools/list')).body?.result?.tools ?? []).map(
      ({ name }) => name,
    )

    expect(adminTools).toContain('add_playlist_track_from_url')
    expect(adminTools).toContain('sync_playlist_links')
    expect(adminTools).toContain('import_playlist_from_url')

    const created = Schema.decodeUnknownSync(
      Schema.Struct({ playlistId: Schema.String, revision: Schema.Int }),
    )(
      result(
        (
          await rpc('create_playlist', {
            operation: 'create_playlist',
            requestId: nextRequestId(),
            metadata: {
              title: 'URL add target',
              slug: 'url-add-target',
              description: null,
              coverImageUrl: null,
            },
          })
        ).body,
      ),
    )

    const url = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=fixture'
    const changedUrl = 'https://open.spotify.com/track/2T3Qwtj4INKHAAXD7WzFd8'

    expect(
      failureCode(
        (
          await rpc('add_playlist_track_from_url', {
            operation: 'add_playlist_track_from_url',
            requestId: nextRequestId(),
            playlistId: created.playlistId,
            expectedRevision: 99,
            url,
          })
        ).body,
      ),
    ).toBe('conflict')
    expect(scrapeInputs).toHaveLength(0)

    expect(
      failureCode(
        (
          await rpc('add_playlist_track_from_url', {
            operation: 'add_playlist_track_from_url',
            requestId: nextRequestId(),
            playlistId: created.playlistId,
            expectedRevision: created.revision,
            url: 'https://open.spotify.com/album/2T3Qwtj4INKHAAXD7WzFd8',
          })
        ).body,
      ),
    ).toBe('invalid_input')
    expect(scrapeInputs).toHaveLength(0)

    const add = {
      operation: 'add_playlist_track_from_url',
      requestId: nextRequestId(),
      playlistId: created.playlistId,
      expectedRevision: created.revision,
      url,
    }

    const added = Schema.decodeUnknownSync(PlaylistUrlAddResult)(
      result((await rpc('add_playlist_track_from_url', add)).body),
    )

    expect(added).toMatchObject({
      playlistId: created.playlistId,
      revision: 1,
      changed: true,
      membershipCount: 1,
      replayed: false,
      trackDisposition: 'created',
      completion: 'completed',
    })
    expect(scrapeInputs).toHaveLength(1)
    expect(await db.select().from(musicTracksTable)).toHaveLength(1)
    expect(await db.select().from(musicPlaylistTracksTable)).toMatchObject([
      { playlistId: created.playlistId, trackId: added.trackId, position: 0 },
    ])
    expect(
      await db
        .select()
        .from(musicPlaylistsTable)
        .where(eq(musicPlaylistsTable.id, created.playlistId)),
    ).toMatchObject([{ revision: 1 }])

    const replayed = Schema.decodeUnknownSync(PlaylistUrlAddResult)(
      result((await rpc('add_playlist_track_from_url', add)).body),
    )

    expect(replayed).toEqual({ ...added, replayed: true })
    expect(scrapeInputs).toHaveLength(1)
    expect(await db.select().from(musicTracksTable)).toHaveLength(1)
    expect(await db.select().from(musicPlaylistTracksTable)).toHaveLength(1)

    expect(
      result(
        (
          await rpc('update_playlist', {
            operation: 'update_playlist',
            requestId: nextRequestId(),
            playlistId: created.playlistId,
            expectedRevision: 1,
            metadata: { title: 'Edited after URL add' },
          })
        ).body,
      ),
    ).toMatchObject({ revision: 2 })
    expect(
      Schema.decodeUnknownSync(PlaylistUrlAddResult)(
        result((await rpc('add_playlist_track_from_url', add)).body),
      ),
    ).toEqual({ ...added, replayed: true })
    expect(scrapeInputs).toHaveLength(1)

    expect(
      failureCode((await rpc('add_playlist_track_from_url', { ...add, url: changedUrl })).body),
    ).toBe('conflict')
    expect(scrapeInputs).toHaveLength(1)
    expect(await db.select().from(musicTracksTable)).toHaveLength(1)
    expect(await db.select().from(musicPlaylistTracksTable)).toHaveLength(1)

    expect(
      failureCode((await rpc('add_playlist_track_from_url', { ...add, expectedRevision: 1 })).body),
    ).toBe('conflict')
    expect(scrapeInputs).toHaveLength(1)

    const narrowClient = await fixture.register(
      'catalogue:read catalogue:write catalogue:import playlists:write offline_access',
    )

    const narrowToken = await grant(
      narrowClient,
      'catalogue:read catalogue:write catalogue:import playlists:write',
    )

    const narrowTools = (
      (await rpc('', {}, narrowToken, 'tools/list')).body?.result?.tools ?? []
    ).map(({ name }) => name)

    expect(narrowTools).not.toContain('add_playlist_track_from_url')
    expect(
      failureCode(
        (
          await rpc(
            'add_playlist_track_from_url',
            { ...add, requestId: nextRequestId() },
            narrowToken,
          )
        ).body,
      ),
    ).toBe('access_denied')

    await db
      .update(oauthAccessToken)
      .set({ revoked: new Date() })
      .where(eq(oauthAccessToken.clientId, client))
    const revoked = await rpc('add_playlist_track_from_url', add)
    expect(revoked.status).toBe(401)
    expect(revoked.body).toBeUndefined()
    expect(scrapeInputs).toHaveLength(1)
    expect(await db.select().from(musicTracksTable)).toHaveLength(1)
    expect(await db.select().from(musicPlaylistTracksTable)).toHaveLength(1)
    expect(artworkFetches).toBe(0)
  } finally {
    await app.dispose()
  }
}, 30_000)
