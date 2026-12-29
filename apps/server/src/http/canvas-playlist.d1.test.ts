import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  musicEntityLinksTable,
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { postViewerGrants } from '@/db/post-viewer-grant.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { ConfigService, createConfig } from '@/services/config.service'
import { getPublicPlaylistEffect } from '@/services/music-entity/playlist.service'
import { R2ObjectStoreClientLayer } from '@/services/storage/r2-object-store-client'
import { db, d1 } from '@/test/database'
import { createTestWebHandler } from '@/test/http-handler'
import { testR2Bucket } from '@/test/r2-bucket'

const postId = 'canvas-playlist-post'

const playlistId = 'canvas-playlist-private'

const key = 'private/canvases/boneless/playlist.json'

const path = '/api/content/posts/canvas-playlist-post/canvas/playlist'

const runtime = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response() } }',
  compatibilityDate: '2026-07-04',
  compatibilityFlags: ['nodejs_compat'],
  r2Buckets: ['CANVAS_PLAYLIST'],
})

let web: ReturnType<typeof createTestWebHandler>

let bucket: Awaited<ReturnType<typeof runtime.getR2Bucket>>

beforeAll(async () => {
  bucket = await runtime.getR2Bucket('CANVAS_PLAYLIST')
  const native = testR2Bucket(bucket)
  const config = Layer.succeed(ConfigService, createConfig())

  const storage = R2ObjectStoreClientLayer({ userContent: native, mixes: native }, async () => {
    throw new Error('Expected native R2')
  }).pipe(Layer.provide(config))

  web = createTestWebHandler(d1, undefined, storage, undefined, config)

  const actors = ['owner', 'viewer', 'other', 'admin', 'banned']
  await db.insert(user).values(
    actors.map((name) => ({
      id: `canvas-pl-${name}`,
      name,
      email: `canvas-pl-${name}@example.test`,
      role: name === 'admin' || name === 'banned' ? 'admin' : 'creator',
      banned: name === 'banned',
    })),
  )
  await db.insert(session).values(
    actors.map((name) => ({
      id: `canvas-pl-session-${name}`,
      userId: `canvas-pl-${name}`,
      token: `canvas-pl-token-${name}`,
      expiresAt: new Date(Date.now() + 3600000),
    })),
  )
  await db.insert(postsTable).values([
    {
      id: postId,
      slug: postId,
      type: 'post',
      draft: true,
      title: 'Canvas',
      content: '::canvas{name="boneless"}',
    },
    {
      id: 'canvas-pl-copy',
      slug: 'canvas-pl-copy',
      type: 'post',
      draft: true,
      title: 'Copy',
      content: '::canvas{name="boneless"}',
    },
    {
      id: 'canvas-pl-no-directive',
      slug: 'canvas-pl-no-directive',
      type: 'post',
      draft: true,
      title: 'No canvas',
      content: 'Text',
    },
  ])
  await db.insert(postCreators).values([
    { postId, creatorId: 'canvas-pl-owner' },
    { postId: 'canvas-pl-copy', creatorId: 'canvas-pl-owner' },
    { postId: 'canvas-pl-no-directive', creatorId: 'canvas-pl-owner' },
  ])
  await seedMusicLookups(db)
  await db
    .insert(musicPlaylistsTable)
    .values({ id: playlistId, slug: playlistId, title: 'Private', revision: 7 })
  await db.insert(musicTracksTable).values([
    { id: 'canvas-pl-track-a', slug: 'canvas-pl-track-a', title: 'A', artistNames: ['One'] },
    { id: 'canvas-pl-track-b', slug: 'canvas-pl-track-b', title: 'B', artistNames: ['Two'] },
  ])
  await db.insert(musicPlaylistTracksTable).values([
    { playlistId, trackId: 'canvas-pl-track-a', position: 2 },
    { playlistId, trackId: 'canvas-pl-track-b', position: 1 },
  ])
})

afterAll(async () => {
  await web?.dispose()
  await runtime.dispose()
})

const request = (actor?: string, target = path) =>
  web.handler(
    new Request(`http://localhost${target}`, {
      headers: actor ? { authorization: `Bearer canvas-pl-token-${actor}` } : {},
    }),
  )

const putBinding = (body: string, metadataPostId = postId) =>
  bucket.put(key, body, { customMetadata: { 'post-id': metadataPostId } })

const validBinding = JSON.stringify({ postId, playlistId })

test('private snapshot enforces current draft authorization and exposes only ordered safe fields', async () => {
  await putBinding(validBinding)

  for (const actor of [undefined, 'other', 'viewer', 'banned']) {
    const response = await request(actor)
    expect(response.status).toBe(404)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toMatch(/cookie, authorization/i)
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  }

  await db.insert(postViewerGrants).values({
    postId,
    userId: 'canvas-pl-viewer',
    grantedByUserId: 'canvas-pl-owner',
    grantedAt: new Date(),
  })

  for (const actor of ['owner', 'viewer', 'admin']) {
    const response = await request(actor)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      revision: 7,
      tracks: [
        {
          trackId: 'canvas-pl-track-b',
          position: 1,
          title: 'B',
          artistNames: ['Two'],
          coverImageUrl: null,
          links: [],
        },
        {
          trackId: 'canvas-pl-track-a',
          position: 2,
          title: 'A',
          artistNames: ['One'],
          coverImageUrl: null,
          links: [],
        },
      ],
    })
  }

  await db.delete(postViewerGrants).where(eq(postViewerGrants.postId, postId))
  expect((await request('viewer')).status).toBe(404)
  expect((await request('owner', '/api/content/posts/canvas-pl-copy/canvas/playlist')).status).toBe(
    404,
  )
  expect(
    (await request('owner', '/api/content/posts/canvas-pl-no-directive/canvas/playlist')).status,
  ).toBe(404)

  const publicResult = await Effect.runPromise(
    Effect.result(getPublicPlaylistEffect(playlistId)).pipe(
      Effect.provide(Layer.succeed(Database, db)),
    ),
  )

  expect(publicResult._tag).toBe('Failure')
})

test('snapshot projects verified track links and cover artwork while excluding unverified links', async () => {
  await db
    .update(musicTracksTable)
    .set({ coverImageUrl: 'https://cdn.example.test/track-a.jpg' })
    .where(eq(musicTracksTable.id, 'canvas-pl-track-a'))

  await db.insert(musicEntityLinksTable).values([
    {
      entityType: 'track',
      entityId: 'canvas-pl-track-a',
      platform: 'tidal',
      url: 'https://tidal.com/track/a',
    },
    {
      entityType: 'track',
      entityId: 'canvas-pl-track-a',
      platform: 'spotify',
      url: 'https://open.spotify.com/track/a',
      metadata: { secret: 'not-projected' },
    },
    {
      entityType: 'track',
      entityId: 'canvas-pl-track-a',
      platform: 'deezer',
      url: 'https://deezer.com/track/a',
      status: 'rejected',
    },
    {
      entityType: 'track',
      entityId: 'canvas-pl-track-b',
      platform: 'apple_music',
      url: 'https://music.apple.com/track/b',
    },
    {
      entityType: 'playlist',
      entityId: 'canvas-pl-track-a',
      platform: 'bandcamp',
      url: 'https://bandcamp.com/playlist-a',
    },
    {
      entityType: 'track',
      entityId: 'canvas-pl-library-only',
      platform: 'soundcloud',
      url: 'https://soundcloud.com/library-only',
    },
  ])

  const response = await request('owner')

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({
    revision: 7,
    tracks: [
      {
        trackId: 'canvas-pl-track-b',
        position: 1,
        title: 'B',
        artistNames: ['Two'],
        coverImageUrl: null,
        links: [{ platform: 'apple_music', url: 'https://music.apple.com/track/b' }],
      },
      {
        trackId: 'canvas-pl-track-a',
        position: 2,
        title: 'A',
        artistNames: ['One'],
        coverImageUrl: 'https://cdn.example.test/track-a.jpg',
        links: [
          { platform: 'spotify', url: 'https://open.spotify.com/track/a' },
          { platform: 'tidal', url: 'https://tidal.com/track/a' },
        ],
      },
    ],
  })
})

test('missing, malformed, mismatched and published bindings do not expose a playlist', async () => {
  await bucket.delete(key)
  expect((await request('owner')).status).toBe(404)

  for (const { body, metadata } of [
    { body: 'not json', metadata: postId },
    { body: JSON.stringify({ postId: 'wrong', playlistId }), metadata: postId },
    { body: validBinding, metadata: 'wrong' },
    { body: JSON.stringify({ postId }), metadata: postId },
  ]) {
    await putBinding(body, metadata)
    expect((await request('owner')).status).toBe(404)
  }

  await putBinding(validBinding)
  await db
    .update(musicPlaylistsTable)
    .set({ publishedAt: new Date() })
    .where(eq(musicPlaylistsTable.id, playlistId))
  expect((await request('owner')).status).toBe(404)
})

test('oversized playlists fail rather than returning a partial snapshot', async () => {
  await db
    .update(musicPlaylistsTable)
    .set({ publishedAt: null })
    .where(eq(musicPlaylistsTable.id, playlistId))

  for (let offset = 0; offset < 99; offset += 10) {
    const tracks = Array.from({ length: Math.min(10, 99 - offset) }, (_, index) => ({
      id: `canvas-pl-overflow-${offset + index}`,
      slug: `canvas-pl-overflow-${offset + index}`,
      title: 'Overflow',
    }))

    await db.insert(musicTracksTable).values(tracks)
    await db.insert(musicPlaylistTracksTable).values(
      tracks.map((track, index) => ({
        playlistId,
        trackId: track.id,
        position: offset + index + 3,
      })),
    )
  }

  expect((await request('owner')).status).toBe(503)
})
