import { eq, sql } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import {
  musicAlbumsTable,
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { ConfigService } from '@/services/config.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

import { MusicRelationshipsResult, SearchMusicResult } from '../music-read/contracts'
import { PlaylistCommandResult, PlaylistEditSnapshot } from './contracts'

const Envelope = Schema.Struct({
  result: Schema.optional(
    Schema.Struct({
      isError: Schema.optional(Schema.Boolean),
      structuredContent: Schema.optional(Schema.Unknown),
      tools: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String }))),
      content: Schema.optional(
        Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optional(Schema.String) })),
      ),
    }),
  ),
  error: Schema.optional(Schema.Unknown),
})

test('real OAuth MCP commands enforce separate publication consent, replay and competing revisions', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db.update(oauthResource).set({
    allowedScopes: JSON.stringify([
      'catalogue:read',
      'playlists:write',
      'playlists:publish',
      'offline_access',
    ]),
  })

  const client = await fixture.register(
    'catalogue:read playlists:write playlists:publish offline_access',
  )

  const grant = async (scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(
          client,
          await fixture.authorize(client, 'owner', `${scope} offline_access`),
        )
      ).json(),
    ).access_token

  const writer = await grant('catalogue:read playlists:write')
  const publisher = await grant('playlists:write playlists:publish')
  const reader = await grant('catalogue:read')

  const app = createTestWebHandler(
    db.$client,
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
  )

  try {
    const rpc = async (
      name: string,
      args: Schema.Json,
      token = writer,
      expectedStatus = 200,
      method = 'tools/call',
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
      expect(response.status).toBe(expectedStatus)
      expect(response.headers.get('cache-control')).toBe('private, no-store')

      const payload =
        text.startsWith('event:') || text.startsWith('data:')
          ? text
              .split('\n')
              .find((line) => line.startsWith('data:'))
              ?.slice(5)
          : text

      return Schema.decodeUnknownSync(Schema.fromJsonString(Envelope))(payload || '{}')
    }

    const result = (body: typeof Envelope.Type) => {
      expect(body.error).toBeUndefined()
      expect(body.result?.isError).not.toBe(true)

      return Schema.decodeUnknownSync(PlaylistCommandResult)(body.result?.structuredContent)
    }

    const failure = (body: typeof Envelope.Type) => {
      expect(body.result?.isError).toBe(true)

      return Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Struct({ code: Schema.String })),
      )(body.result?.content?.[0]?.text ?? '').code
    }

    const writerTools = (await rpc('', {}, writer, 200, 'tools/list')).result?.tools?.map(
      ({ name }) => name,
    )

    const readerTools = (await rpc('', {}, reader, 200, 'tools/list')).result?.tools?.map(
      ({ name }) => name,
    )

    expect(writerTools).toEqual(
      expect.arrayContaining([
        'search_music',
        'get_album_tracks',
        'get_playlist_for_edit',
        'create_playlist',
        'add_playlist_tracks',
        'reorder_playlist_tracks',
      ]),
    )
    expect(writerTools).not.toContain('publish_playlist')
    expect(readerTools).toContain('search_music')
    expect(readerTools).not.toContain('create_playlist')
    expect(readerTools).not.toContain('get_playlist_for_edit')

    const create = {
      operation: 'create_playlist',
      requestId: crypto.randomUUID(),
      metadata: {
        title: 'OAuth playlist',
        slug: 'oauth-playlist',
        description: null,
        coverImageUrl: null,
      },
    }

    const created = result(await rpc('create_playlist', create))
    expect(created).toMatchObject({ revision: 0, membershipCount: 0, replayed: false })
    expect(result(await rpc('create_playlist', create))).toEqual({ ...created, replayed: true })
    expect(
      failure(
        await rpc(
          'create_playlist',
          {
            ...create,
            requestId: crypto.randomUUID(),
          },
          reader,
        ),
      ),
    ).toBe('access_denied')
    expect(
      failure(
        await rpc(
          'get_playlist_for_edit',
          {
            playlistId: created.playlistId,
          },
          reader,
        ),
      ),
    ).toBe('access_denied')
    expect(
      Schema.decodeUnknownSync(PlaylistEditSnapshot)(
        (await rpc('get_playlist_for_edit', { playlistId: created.playlistId })).result
          ?.structuredContent,
      ),
    ).toMatchObject({
      playlistId: created.playlistId,
      revision: 0,
      publishedAt: null,
      members: [],
    })

    const hiddenPublication = await rpc('update_playlist', {
      operation: 'update_playlist',
      playlistId: created.playlistId,
      expectedRevision: 0,
      requestId: crypto.randomUUID(),
      metadata: { title: 'Hidden publication', publishedAt: 1 },
    })

    expect(
      hiddenPublication.error !== undefined || hiddenPublication.result?.isError === true,
    ).toBe(true)
    expect((await db.select().from(musicPlaylistsTable))[0]?.title).toBe('OAuth playlist')
    await db.insert(musicAlbumsTable).values({
      id: 'release',
      title: 'Burial fixture release',
      slug: 'burial-fixture-release',
    })
    await db.insert(musicTracksTable).values([
      { id: 'last', title: 'Last', slug: 'last', albumId: 'release', trackNumber: 2 },
      { id: 'first', title: 'First', slug: 'first', albumId: 'release', trackNumber: 1 },
    ])
    expect(
      Schema.decodeUnknownSync(SearchMusicResult)(
        (await rpc('search_music', { query: 'Burial', entityType: 'album' })).result
          ?.structuredContent,
      ),
    ).toMatchObject({
      result: {
        status: 'complete',
        entities: [{ entityId: 'release' }],
        pagination: { hasMore: false },
      },
    })

    const albumTracks = Schema.decodeUnknownSync(MusicRelationshipsResult)(
      (await rpc('get_album_tracks', { albumId: 'release' })).result?.structuredContent,
    )

    expect(albumTracks.relationships.map(({ entity }) => entity.entityId)).toEqual([
      'first',
      'last',
    ])

    const add = {
      operation: 'add_playlist_tracks',
      requestId: crypto.randomUUID(),
      playlistId: created.playlistId,
      expectedRevision: 0,
      trackIds: ['last', 'first'],
    }

    expect(
      failure(
        await rpc('add_playlist_tracks', {
          ...add,
          requestId: crypto.randomUUID(),
          trackIds: ['missing'],
        }),
      ),
    ).toBe('invalid_input')
    expect((await db.select().from(musicPlaylistsTable))[0]?.revision).toBe(0)

    const preview = await rpc('preview_playlist_changes', {
      operation: 'preview_playlist_changes',
      command: add,
    })

    expect(preview.result?.isError).not.toBe(true)
    expect(preview.result?.structuredContent).toMatchObject({
      changed: true,
      revision: 1,
      before: { members: [] },
      after: {
        publishedAt: null,
        members: [
          { trackId: 'last', position: 0, addedAt: expect.any(Number) },
          { trackId: 'first', position: 1, addedAt: expect.any(Number) },
        ],
      },
    })
    expect(await db.select().from(musicPlaylistTracksTable)).toHaveLength(0)
    const added = result(await rpc('add_playlist_tracks', add))
    expect(added).toMatchObject({ revision: 1, membershipCount: 2 })

    const snapshot = Schema.decodeUnknownSync(PlaylistEditSnapshot)(
      (await rpc('get_playlist_for_edit', { playlistId: created.playlistId })).result
        ?.structuredContent,
    )

    expect(snapshot.members.map(({ trackId }) => trackId)).toEqual(['last', 'first'])
    expect(JSON.stringify(snapshot)).not.toContain('createdById')
    expect(snapshot.publishedAt).toBeNull()
    const target = { playlistId: created.playlistId, expectedRevision: 1 }

    const edits = await Promise.all([
      rpc('reorder_playlist_tracks', {
        operation: 'reorder_playlist_tracks',
        ...target,
        requestId: crypto.randomUUID(),
        trackIds: ['first', 'last'],
      }),
      rpc('remove_playlist_tracks', {
        operation: 'remove_playlist_tracks',
        ...target,
        requestId: crypto.randomUUID(),
        trackIds: ['first'],
      }),
    ])

    expect(edits.filter((edit) => edit.result?.isError !== true)).toHaveLength(1)
    expect(failure(edits.find((edit) => edit.result?.isError === true) ?? {})).toBe('conflict')

    const memberships = await db
      .select()
      .from(musicPlaylistTracksTable)
      .orderBy(musicPlaylistTracksTable.position)

    expect(memberships.map((member) => member.trackId)).toEqual(
      memberships.length === 1 ? ['last'] : ['first', 'last'],
    )

    const publish = {
      operation: 'publish_playlist',
      playlistId: created.playlistId,
      expectedRevision: 2,
      requestId: crypto.randomUUID(),
    }

    expect(failure(await rpc('publish_playlist', publish))).toBe('access_denied')
    expect((await db.select().from(musicPlaylistsTable))[0]?.publishedAt).toBeNull()
    const published = result(await rpc('publish_playlist', publish, publisher))
    expect(published.revision).toBe(3)
    expect(result(await rpc('add_playlist_tracks', add))).toEqual({ ...added, replayed: true })

    const bounded = result(
      await rpc('create_playlist', {
        ...create,
        requestId: crypto.randomUUID(),
        metadata: { ...create.metadata, slug: 'bounded-playlist' },
      }),
    )

    const trackIds = Array.from(
      { length: 500 },
      (_, index) => `bounded-${String(index).padStart(72, '0')}`,
    )

    const now = Date.now()
    await db.run(sql`INSERT INTO music_tracks (id,title,slug,createdAt,updatedAt)
      SELECT value,value,value,${now},${now} FROM json_each(${JSON.stringify(trackIds)})`)

    for (let offset = 0; offset < trackIds.length; offset += 100) {
      expect(
        result(
          await rpc('add_playlist_tracks', {
            operation: 'add_playlist_tracks',
            requestId: crypto.randomUUID(),
            playlistId: bounded.playlistId,
            expectedRevision: offset / 100,
            trackIds: trackIds.slice(offset, offset + 100),
          }),
        ),
      ).toMatchObject({ revision: offset / 100 + 1, membershipCount: offset + 100 })
    }

    const reversed = trackIds.toReversed()
    expect(
      result(
        await rpc('reorder_playlist_tracks', {
          operation: 'reorder_playlist_tracks',
          requestId: crypto.randomUUID(),
          playlistId: bounded.playlistId,
          expectedRevision: 5,
          trackIds: reversed,
        }),
      ),
    ).toMatchObject({ revision: 6, membershipCount: 500 })

    const full = Schema.decodeUnknownSync(PlaylistEditSnapshot)(
      (await rpc('get_playlist_for_edit', { playlistId: bounded.playlistId })).result
        ?.structuredContent,
    )

    expect(full.members.map(({ trackId }) => trackId)).toEqual(reversed)
    await db.insert(musicPlaylistTracksTable).values({
      playlistId: bounded.playlistId,
      trackId: 'first',
      position: 500,
    })
    expect(
      failure(
        await rpc('get_playlist_for_edit', {
          playlistId: bounded.playlistId,
        }),
      ),
    ).toBe('invalid_input')

    await db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
    // A ban invalidates the persisted credential at transport admission, before receipt disclosure.
    expect(await rpc('publish_playlist', publish, publisher, 401)).toEqual({})
    expect((await db.select().from(musicPlaylistsTable))[0]?.revision).toBe(3)
  } finally {
    await app.dispose()
  }
}, 30_000)
