import { eq, sql } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import {
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicSourceIdentitiesTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { ConfigService } from '@/services/config.service'
import {
  MusicLinkScraperService,
  MusicScraperError,
  type MusicScrapeInput,
} from '@/services/music-link-scraper.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

const Envelope = Schema.Struct({
  result: Schema.optionalKey(
    Schema.Struct({
      isError: Schema.optionalKey(Schema.Boolean),
      structuredContent: Schema.optionalKey(Schema.Unknown),
      content: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
        ),
      ),
    }),
  ),
  error: Schema.optionalKey(Schema.Unknown),
})

const ToolError = Schema.fromJsonString(
  Schema.Struct({ code: Schema.String, message: Schema.String }),
)

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `10000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

test('accepted URL-add intent stays immutable when provider work mutates the playlist before membership', async () => {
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

  const token = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await fixture.exchange(
        client,
        await fixture.authorize(
          client,
          'owner',
          'catalogue:read catalogue:write catalogue:import providers:read playlists:write offline_access',
        ),
      )
    ).json(),
  ).access_token

  let targetPlaylistId: string | undefined
  let scrapeCount = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: (input: MusicScrapeInput) =>
      Effect.gen(function* () {
        scrapeCount += 1

        if (targetPlaylistId !== undefined) {
          const playlistId = targetPlaylistId
          targetPlaylistId = undefined

          yield* Effect.tryPromise({
            try: () =>
              db
                .update(musicPlaylistsTable)
                .set({
                  title: 'Concurrent browser edit',
                  revision: sql`${musicPlaylistsTable.revision} + 1`,
                })
                .where(eq(musicPlaylistsTable.id, playlistId)),
            catch: () =>
              new MusicScraperError({
                message: 'Failed controlled concurrent playlist edit',
                provider: 'controlled',
              }),
          })
        }

        expect(input.url).toBe('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')

        return {
          links: [],
          entityMeta: {
            title: 'Committed before membership conflict',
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
    undefined,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
    undefined,
    undefined,
    { musicLinkScraper: scraper },
  )

  try {
    const rpc = async (name: string, args: Schema.Json) => {
      const response = await app.handler(
        new Request(fixture.config.mcp.resourceUrl, {
          method: 'POST',
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': 'tools/call',
            'mcp-name': name,
            authorization: `Bearer ${Redacted.value(token)}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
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

    const failure = (body: typeof Envelope.Type | undefined) => {
      expect(body?.result?.isError).toBe(true)

      return Schema.decodeUnknownSync(ToolError)(body?.result?.content?.[0]?.text ?? '')
    }

    const createPlaylist = async (slug: string) => {
      const response = await rpc('create_playlist', {
        operation: 'create_playlist',
        requestId: nextRequestId(),
        metadata: {
          title: slug,
          slug,
          description: null,
          coverImageUrl: null,
        },
      })

      expect(response.status).toBe(200)

      return Schema.decodeUnknownSync(
        Schema.Struct({ playlistId: Schema.String, revision: Schema.Int }),
      )(response.body?.result?.structuredContent)
    }

    const playlistA = await createPlaylist('partial-a')
    const playlistB = await createPlaylist('partial-b')
    const url = 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=partial'
    const requestId = nextRequestId()

    const add = {
      operation: 'add_playlist_track_from_url',
      requestId,
      playlistId: playlistA.playlistId,
      expectedRevision: playlistA.revision,
      url,
    }

    targetPlaylistId = playlistA.playlistId
    const partialFailure = failure((await rpc('add_playlist_track_from_url', add)).body)

    expect(partialFailure.code).toBe('conflict')
    expect(partialFailure.message).toContain('may have committed')
    expect(scrapeCount).toBe(1)
    expect(await db.select().from(musicTracksTable)).toHaveLength(1)
    expect(await db.select().from(musicSourceIdentitiesTable)).toHaveLength(1)
    expect(
      await db
        .select()
        .from(musicPlaylistTracksTable)
        .where(eq(musicPlaylistTracksTable.playlistId, playlistA.playlistId)),
    ).toEqual([])
    expect(
      await db
        .select()
        .from(musicPlaylistsTable)
        .where(eq(musicPlaylistsTable.id, playlistA.playlistId)),
    ).toMatchObject([{ revision: 1, title: 'Concurrent browser edit' }])

    const retryFailure = failure((await rpc('add_playlist_track_from_url', add)).body)
    expect(retryFailure.code).toBe('conflict')
    expect(scrapeCount).toBe(1)
    expect(await db.select().from(musicTracksTable)).toHaveLength(1)
    expect(
      await db
        .select()
        .from(musicPlaylistTracksTable)
        .where(eq(musicPlaylistTracksTable.playlistId, playlistA.playlistId)),
    ).toEqual([])
    expect(
      await db
        .select()
        .from(musicPlaylistsTable)
        .where(eq(musicPlaylistsTable.id, playlistA.playlistId)),
    ).toMatchObject([{ revision: 1, title: 'Concurrent browser edit' }])

    const changedPlaylist = failure(
      (
        await rpc('add_playlist_track_from_url', {
          ...add,
          playlistId: playlistB.playlistId,
        })
      ).body,
    )

    expect(changedPlaylist.code).toBe('conflict')
    expect(scrapeCount).toBe(1)
    expect(
      await db
        .select()
        .from(musicPlaylistTracksTable)
        .where(eq(musicPlaylistTracksTable.playlistId, playlistB.playlistId)),
    ).toEqual([])
    expect(
      await db
        .select()
        .from(musicPlaylistsTable)
        .where(eq(musicPlaylistsTable.id, playlistB.playlistId)),
    ).toMatchObject([{ revision: 0, title: 'partial-b' }])

    const changedRevision = failure(
      (await rpc('add_playlist_track_from_url', { ...add, expectedRevision: 1 })).body,
    )

    expect(changedRevision.code).toBe('conflict')
    expect(scrapeCount).toBe(1)
    expect(
      await db
        .select()
        .from(musicPlaylistTracksTable)
        .where(eq(musicPlaylistTracksTable.playlistId, playlistA.playlistId)),
    ).toEqual([])
  } finally {
    await app.dispose()
  }
}, 30_000)
