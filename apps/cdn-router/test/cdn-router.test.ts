import { env } from 'cloudflare:workers'
import { describe, expect, test, vi } from 'vitest'

import { createPreviewGrant } from '../../../packages/core/src/media-preview'
import worker from '../src/index'

const IncomingRequest = Request<unknown, IncomingRequestCfProperties>

const fetchWorker = (request: Request) => worker.fetch(new IncomingRequest(request), env)

describe('CDN router Worker', () => {
  test('isolates active uploaded documents on public and historical routes, including transforms', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'

    for (const [bucket, route] of [
      [env.USER_CONTENT, 'user-content'],
      [env.MIXES, 'mixes'],
    ] as const) {
      await bucket.put('active.svg', svg, { httpMetadata: { contentType: 'image/svg+xml' } })

      for (const suffix of ['', '?w=100&f=webp']) {
        const response = await fetchWorker(
          new Request(`https://cdn.example/${route}/active.svg${suffix}`),
        )

        expect(response.status).toBe(200)
        expect(response.headers.get('content-security-policy')).toBe(
          "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        )
        expect(response.headers.get('x-content-type-options')).toBe('nosniff')
        await response.arrayBuffer()
      }
    }
  })

  test('serves byte ranges with the original object size', async () => {
    const body = Uint8Array.from({ length: 256 }, (_, index) => index)
    await env.USER_CONTENT.put('range.bin', body)

    const response = await fetchWorker(
      new Request('https://cdn.example/user-content/range.bin', {
        headers: { Range: 'bytes=0-99' },
      }),
    )

    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 0-99/256')
    expect(response.headers.get('content-length')).toBe('100')
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(body.slice(0, 100))
  })

  test('serves HEAD metadata without a body', async () => {
    await env.MIXES.put('track.mp3', 'audio bytes', {
      httpMetadata: {
        contentType: 'audio/mpeg',
        cacheControl: 'public, max-age=3600',
      },
      customMetadata: { source: 'migration-test' },
    })

    const response = await fetchWorker(
      new Request('https://cdn.example/mixes/track.mp3', { method: 'HEAD' }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('audio/mpeg')
    expect(response.headers.get('cache-control')).toBe('public, max-age=3600')
    expect(response.headers.get('content-length')).toBe(String('audio bytes'.length))
    expect(response.headers.get('x-amz-meta-source')).toBe('migration-test')
    expect(await response.text()).toBe('')
  })

  test('returns 304 for matching ETags and unmodified dates', async () => {
    const object = await env.USER_CONTENT.put('conditional.txt', 'conditional body')

    if (object === null) throw new Error('Failed to seed conditional test object')

    const etagResponse = await fetchWorker(
      new Request('https://cdn.example/user-content/conditional.txt', {
        headers: { 'If-None-Match': object.httpEtag },
      }),
    )

    const dateResponse = await fetchWorker(
      new Request('https://cdn.example/user-content/conditional.txt', {
        headers: { 'If-Modified-Since': new Date(Date.now() + 60_000).toUTCString() },
      }),
    )

    expect(etagResponse.status).toBe(304)
    expect(await etagResponse.text()).toBe('')
    expect(dateResponse.status).toBe(304)
    expect(await dateResponse.text()).toBe('')
  })

  test('returns 404 for missing objects and unmatched prefixes', async () => {
    const missing = await fetchWorker(
      new Request('https://cdn.example/user-content/does-not-exist.jpg'),
    )

    const unmatched = await fetchWorker(new Request('https://cdn.example/private/file.txt'))

    expect(missing.status).toBe(404)
    expect(unmatched.status).toBe(404)
  })

  test('sends CORS headers on hits, misses and rejected methods', async () => {
    await env.MIXES.put('cors.mp3', 'audio bytes')

    const hit = await fetchWorker(new Request('https://cdn.example/mixes/cors.mp3'))
    const miss = await fetchWorker(new Request('https://cdn.example/mixes/absent.mp3'))

    const rejected = await fetchWorker(
      new Request('https://cdn.example/mixes/cors.mp3', { method: 'POST' }),
    )

    expect(hit.status).toBe(200)
    expect(miss.status).toBe(404)
    expect(rejected.status).toBe(405)

    for (const response of [hit, miss, rejected]) {
      expect(response.headers.get('access-control-allow-origin')).toBe('*')
      expect(response.headers.get('access-control-expose-headers')).toBe('ETag')
    }
  })

  test('caches transformed public variants in IMAGE_VARIANTS and invalidates on ETag change', async () => {
    // Valid 1x1 PNG bytes so Miniflare's real Images binding transforms cleanly without mocks.
    const png1x1 = Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
      0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0,
      5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ])

    const png1x1Alt = Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
      0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 96, 96, 248, 255, 31, 0, 3,
      2, 1, 255, 230, 119, 11, 174, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ])

    await env.USER_CONTENT.put('cover-cache-test.png', png1x1, {
      httpMetadata: { contentType: 'image/png' },
    })

    const spy = vi.spyOn(env.IMAGES, 'input')

    try {
      // First request transforms and persists to IMAGE_VARIANTS
      const first = await fetchWorker(
        new Request('https://cdn.example/user-content/cover-cache-test.png?w=300&q=75&f=webp'),
      )

      expect(first.status).toBe(200)
      expect(first.headers.get('content-type')).toBe('image/webp')
      expect((await first.arrayBuffer()).byteLength).toBeGreaterThan(0)
      expect(spy).toHaveBeenCalledTimes(1)

      // Equivalent snapped width/quality (320 / 80) hits cache with zero new transform calls
      const second = await fetchWorker(
        new Request('https://cdn.example/user-content/cover-cache-test.png?w=320&q=80&f=webp'),
      )

      expect(second.status).toBe(200)
      expect(second.headers.get('content-type')).toBe('image/webp')
      expect((await second.arrayBuffer()).byteLength).toBeGreaterThan(0)
      expect(spy).toHaveBeenCalledTimes(1)

      // Matching If-None-Match returns 304 without transforming
      const etag = second.headers.get('etag')
      expect(etag).toBeTruthy()

      const notModified = await fetchWorker(
        new Request('https://cdn.example/user-content/cover-cache-test.png?w=320&q=80&f=webp', {
          headers: { 'If-None-Match': etag ?? '' },
        }),
      )

      expect(notModified.status).toBe(304)
      expect(spy).toHaveBeenCalledTimes(1)

      // Overwriting the original object changes its ETag and triggers a fresh transform
      await env.USER_CONTENT.put('cover-cache-test.png', png1x1Alt, {
        httpMetadata: { contentType: 'image/png' },
      })

      const third = await fetchWorker(
        new Request('https://cdn.example/user-content/cover-cache-test.png?w=320&q=80&f=webp'),
      )

      expect(third.status).toBe(200)
      expect(third.headers.get('content-length')).toBeTruthy()
      expect((await third.arrayBuffer()).byteLength).toBeGreaterThan(0)
      expect(spy).toHaveBeenCalledTimes(2)

      // Range header on a transform request must not feed a partial slice to env.IMAGES
      const ranged = await fetchWorker(
        new Request('https://cdn.example/user-content/cover-cache-test.png?w=160&q=80&f=webp', {
          headers: { Range: 'bytes=0-15' },
        }),
      )

      expect(ranged.status).toBe(200)
      expect(ranged.headers.get('content-type')).toBe('image/webp')
      expect((await ranged.arrayBuffer()).byteLength).toBeGreaterThan(0)
    } finally {
      spy.mockRestore()
    }
  })

  test('never stores authorized private media transforms in IMAGE_VARIANTS', async () => {
    const png1x1 = Uint8Array.from([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0,
      0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 240, 31, 0,
      5, 0, 1, 255, 137, 153, 61, 29, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ])

    const key = 'private/owner/secret-draft/cover.png'
    const assetPath = `/user-content/${key}`
    const secret = 'test-preview-key-for-private-variant-isolation'
    await env.USER_CONTENT.put(key, png1x1, {
      httpMetadata: { contentType: 'image/png' },
    })

    const previewEnv = {
      ...env,
      MEDIA_PREVIEW_KEY: secret,
      MEDIA_PREVIEW_ORIGIN: 'https://goosebumps.fm',
    }

    const token = await createPreviewGrant(
      { path: assetPath, expiresAt: Date.now() + 240_000, audience: 'https://cdn.example' },
      secret,
    )

    const response = await worker.fetch(
      new IncomingRequest(`https://cdn.example${assetPath}?w=160&f=webp`, {
        headers: {
          origin: 'https://goosebumps.fm',
          cookie: `__Secure-gbfm-preview=${token}`,
        },
      }),
      previewEnv,
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    await response.arrayBuffer()

    const listed = await env.IMAGE_VARIANTS?.list({ prefix: 'v1/user-content/private/' })
    expect(listed?.objects ?? []).toHaveLength(0)
  })
})
