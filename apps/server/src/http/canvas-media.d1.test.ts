import { eq } from 'drizzle-orm'
import { Layer } from 'effect'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { postViewerGrants } from '@/db/post-viewer-grant.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { ConfigService, createConfig } from '@/services/config.service'
import { R2ObjectStoreClientLayer } from '@/services/storage/r2-object-store-client'
import { db, d1 } from '@/test/database'
import { createTestWebHandler } from '@/test/http-handler'
import { testR2Bucket } from '@/test/r2-bucket'

const postId = 'canvas-fixture-post'

const slug = 'canvas-fixture-draft'

const owner = 'canvas-fixture-owner'

const admin = 'canvas-fixture-admin'

const viewer = 'canvas-fixture-viewer'

const other = 'canvas-fixture-other'

const stem = 'stems/fixture/drums.mp3'

const audio = 'audio/fixture.mp3'

const bytes = Uint8Array.of(10, 20, 30, 40, 50, 60)

const key = `private/canvases/boneless/${stem}`

const audioKey = `private/canvases/boneless/${audio}`

const directory = `/api/content/posts/${slug}/canvas/`

const assetRoute = `${directory}${stem}`

const audioRoute = `${directory}${audio}`

const cdn = 'https://cdn.canvas-fixture.test'

const runtime = new Miniflare({
  modules: true,
  script: 'export default { fetch() { return new Response() } }',
  compatibilityDate: '2026-07-04',
  compatibilityFlags: ['nodejs_compat'],
  r2Buckets: ['CANVAS'],
})

let web: ReturnType<typeof createTestWebHandler>

beforeAll(async () => {
  const bucket = await runtime.getR2Bucket('CANVAS')
  const native = testR2Bucket(bucket)
  const config = createConfig()

  const configLive = Layer.succeed(ConfigService, {
    ...config,
    urls: { ...config.urls, bucketRouter: cdn },
  })

  const storage = R2ObjectStoreClientLayer({ userContent: native, mixes: native }, async () => {
    throw new Error('Canvas reads must use the local native R2 binding')
  }).pipe(Layer.provide(configLive))

  web = createTestWebHandler(d1, undefined, storage, undefined, configLive)

  await db.insert(user).values(
    [owner, admin, viewer, other].map((id) => ({
      id,
      name: id,
      email: `${id}@example.test`,
      role: id === admin ? 'admin' : 'creator',
    })),
  )
  await db.insert(session).values(
    [owner, admin, viewer, other].map((id) => ({
      id: `session-${id}`,
      userId: id,
      token: `token-${id}`,
      expiresAt: new Date(Date.now() + 3_600_000),
    })),
  )
  const content = '::canvas{name="boneless"}\n\nFixture prose.'
  await db.insert(postsTable).values([
    { id: postId, slug, type: 'post', draft: true, title: 'Draft fixture', content },
    {
      id: 'canvas-copy',
      slug: 'canvas-copy',
      type: 'post',
      draft: true,
      title: 'Duplicated directive',
      content,
    },
    {
      id: 'canvas-published',
      slug: 'canvas-published',
      type: 'post',
      draft: false,
      title: 'Public editorial',
      content,
    },
    {
      id: 'canvas-missing',
      slug: 'canvas-missing',
      type: 'post',
      draft: true,
      title: 'No parsed directive',
      content: `\`\`\`\n${content}\n\`\`\``,
    },
    {
      id: 'canvas-unknown',
      slug: 'canvas-unknown',
      type: 'post',
      draft: true,
      title: 'Unknown canvas',
      content: '::canvas{name="other"}\n\nFixture prose.',
    },
    {
      id: 'canvas-micro',
      slug: 'canvas-micro',
      type: 'micro',
      draft: true,
      title: 'Draft micro',
      content,
    },
  ])
  await db.insert(postCreators).values([
    { postId, creatorId: owner },
    { postId: 'canvas-copy', creatorId: other },
    { postId: 'canvas-published', creatorId: owner },
    { postId: 'canvas-missing', creatorId: owner },
    { postId: 'canvas-unknown', creatorId: owner },
    { postId: 'canvas-micro', creatorId: owner },
  ])

  await bucket.put(key, bytes, {
    httpMetadata: { contentType: 'text/html', cacheControl: 'public, max-age=3600' },
    customMetadata: { 'post-id': postId },
  })
  await bucket.put('private/canvases/boneless/peaks.json', '{}', {
    customMetadata: { 'post-id': postId },
  })
  await bucket.put('private/canvases/boneless/presentation.json', '{"tracks":{}}', {
    customMetadata: { 'post-id': postId },
  })
  await bucket.put('private/canvases/boneless/art/fixture.jpg', bytes, {
    customMetadata: { 'post-id': postId },
  })
  await bucket.put('private/canvases/boneless/art/unassigned.jpg', bytes)
  await bucket.put(audioKey, bytes, {
    customMetadata: { 'post-id': postId },
  })
  await bucket.put('private/canvases/boneless/audio/unassigned.mp3', bytes)
  await bucket.put('private/canvases/other/peaks.json', '{}', {
    customMetadata: { 'post-id': 'canvas-unknown' },
  })
  await bucket.put('private/canvases/boneless/hidden.json', '{}', {
    customMetadata: { 'post-id': postId },
  })
  await bucket.put('private/unrelated/peaks.json', '{}')
})

afterAll(async () => {
  await web?.dispose()
  await runtime.dispose()
})

const request = (path: string, actor?: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers)

  if (actor) headers.set('authorization', `Bearer token-${actor}`)

  return web.handler(new Request(`http://localhost${path}`, { ...init, headers }))
}

test('only a current creator, admin, or granted viewer can read draft canvas assets', async () => {
  for (const actor of [undefined, other, viewer]) {
    const denied = await request(assetRoute, actor, { headers: { range: 'bytes=100-' } })
    expect(denied.status).toBe(404)
    expect(denied.headers.get('cache-control')).toBe('private, no-store')
    expect(denied.headers.get('content-range')).toBeNull()
    expect(denied.headers.get('etag')).toBeNull()
    expect(await denied.text()).toBe('')
  }

  await db.insert(postViewerGrants).values({
    postId,
    userId: viewer,
    grantedByUserId: owner,
    grantedAt: new Date(),
  })

  for (const actor of [owner, admin, viewer]) {
    const response = await request(assetRoute, actor)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('content-type')).toBe('audio/mpeg')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(response.headers.get('vary')).toMatch(/cookie, authorization/i)
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes)
  }

  const json = await request(`${directory}peaks.json`, viewer)
  expect(json.headers.get('content-type')).toBe('application/json')
  expect(await json.json()).toEqual({})
  const presentation = await request(`${directory}presentation.json`, viewer)
  expect(presentation.headers.get('content-type')).toBe('application/json')
  expect(await presentation.json()).toEqual({ tracks: {} })
  const art = await request(`${directory}art/fixture.jpg`, viewer)
  expect(art.headers.get('content-type')).toBe('image/jpeg')
  expect(new Uint8Array(await art.arrayBuffer())).toEqual(bytes)
  const audioResponse = await request(audioRoute, viewer)
  expect(audioResponse.status).toBe(200)
  expect(audioResponse.headers.get('content-type')).toBe('audio/mpeg')
  expect(audioResponse.headers.get('cache-control')).toBe('private, no-store')
  expect(audioResponse.headers.get('x-content-type-options')).toBe('nosniff')
  expect(audioResponse.headers.get('x-robots-tag')).toBe('noindex, nofollow')
  expect(new Uint8Array(await audioResponse.arrayBuffer())).toEqual(bytes)

  await db.delete(postViewerGrants).where(eq(postViewerGrants.postId, postId))
  expect((await request(assetRoute, viewer)).status).toBe(404)
  expect((await request(assetRoute, viewer, { method: 'HEAD' })).status).toBe(404)
})

test('a duplicate directive, an unbound object, and noncanonical paths do not grant storage access', async () => {
  for (const [target, actor] of [
    ['canvas-copy', other],
    ['canvas-published', owner],
    ['canvas-missing', owner],
    ['canvas-unknown', owner],
    ['canvas-micro', owner],
  ]) {
    const denied = await request(`/api/content/posts/${target}/canvas/peaks.json`, actor)
    expect(denied.status).toBe(404)
    expect(await denied.text()).toBe('')
  }

  for (const path of [
    'art/unassigned.jpg',
    'audio/unassigned.mp3',
    'audio/fixture.wav',
    'audio/Upper.mp3',
    'audio/fixture.mp3/extra',
    'hidden.json',
    'art/nonexistent.jpg',
    'stems/fixture/lead.mp3',
    'stems/fixture/drums.wav',
    'stems//fixture/drums.mp3',
    'stems%2Ffixture%2Fdrums.mp3',
    'stems/%2566ixture/drums.mp3',
    'art/%2f..%2f..%2fpeaks.json',
    '%2e%2e%2f%2e%2e%2funrelated%2fpeaks.json',
  ]) {
    const denied = await request(`${directory}${path}`, owner)
    expect(denied.status).toBe(404)
    expect(denied.headers.get('cache-control')).toBe('private, no-store')
    expect(await denied.text()).toBe('')
  }

  await db.update(postsTable).set({ draft: false }).where(eq(postsTable.id, postId))

  try {
    expect((await request(assetRoute)).status).toBe(404)
    expect((await request(assetRoute, owner)).status).toBe(404)
  } finally {
    await db.update(postsTable).set({ draft: true }).where(eq(postsTable.id, postId))
  }
})

test('HEAD and single byte ranges come from local R2 without sharing cacheable responses', async () => {
  const head = await request(assetRoute, owner, { method: 'HEAD', headers: { range: 'bytes=1-3' } })
  expect(head.status).toBe(200)
  expect(head.headers.get('content-length')).toBe('6')
  expect(head.headers.get('accept-ranges')).toBe('bytes')
  expect(head.headers.get('content-range')).toBeNull()
  expect(await head.text()).toBe('')

  for (const { range, contentRange, expected } of [
    { range: 'bytes=0-0', contentRange: 'bytes 0-0/6', expected: [10] },
    { range: 'bytes=2-', contentRange: 'bytes 2-5/6', expected: [30, 40, 50, 60] },
    { range: 'bytes=-2', contentRange: 'bytes 4-5/6', expected: [50, 60] },
    { range: 'bytes=2-99', contentRange: 'bytes 2-5/6', expected: [30, 40, 50, 60] },
  ]) {
    const partial = await request(assetRoute, owner, { headers: { range } })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('cache-control')).toBe('private, no-store')
    expect(partial.headers.get('content-range')).toBe(contentRange)
    expect(partial.headers.get('content-length')).toBe(String(expected.length))
    expect(new Uint8Array(await partial.arrayBuffer())).toEqual(Uint8Array.from(expected))
  }

  for (const range of ['bytes=6-', 'bytes=3-2', 'bytes=-0']) {
    const denied = await request(assetRoute, owner, { headers: { range } })
    expect(denied.status).toBe(416)
    expect(denied.headers.get('content-range')).toBe('bytes */6')
    expect(denied.headers.get('cache-control')).toBe('private, no-store')
    expect(await denied.text()).toBe('')
  }

  for (const headers of [
    { range: 'bytes=0-0,2-3' },
    { range: 'chunks=0-0' },
    { range: 'bytes=0-0', 'if-range': '"old-validator"' },
  ]) {
    const full = await request(assetRoute, owner, { headers: new Headers(headers) })
    expect(full.status).toBe(200)
    expect(full.headers.get('content-range')).toBeNull()
    expect(new Uint8Array(await full.arrayBuffer())).toEqual(bytes)
  }
})

test('the canvas namespace cannot mint a generic CDN preview or be republished as ordinary artwork', async () => {
  const preview = await request('/api/upload/preview', admin, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${cdn}/user-content/${key}` }),
  })

  expect(preview.status).toBe(400)

  for (const visibility of ['private', 'public']) {
    const publish = await request('/api/content/post', admin, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Canvas copy fixture',
        slug: 'canvas-copy-fixture',
        type: 'post',
        content: 'Fixture content',
        thumbnailUrl: `${cdn}/user-content/${visibility}/canvases/boneless/art/fixture.jpg`,
        draft: false,
      }),
    })

    expect(publish.status).toBe(422)
  }
})
