import { Effect, Fiber, Logger } from 'effect'
import { expect, test } from 'vitest'

import { withTestLayer } from '../test/effect'
import { AppleMusicAlbumProvider } from './apple-music-album.provider'

const source = 'https://music.apple.com/us/album/1/77742591'

const album = {
  wrapperType: 'collection',
  collectionType: 'Album',
  collectionId: 77742591,
  collectionName: '-1',
  artistName: 'gel:',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/cover/100x100bb.jpg',
}

test('Apple album lookup pins the exact ID and storefront and returns native import metadata', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = []

  const provider = new AppleMusicAlbumProvider(async (url, init) => {
    requests.push({ url, init })

    return Response.json({ results: [album] })
  })

  const result = await Effect.runPromise(provider.fetchLinks({ url: source, entityType: 'album' }))
  expect(result).toMatchObject({
    links: [
      {
        platform: 'apple_music',
        url: source,
        metadata: { externalId: '77742591', confidence: 'exact_source' },
      },
    ],
    entityMeta: {
      title: '-1',
      artistName: 'gel:',
      type: 'album',
      thumbnailUrl: album.artworkUrl100,
    },
  })
  expect(requests).toHaveLength(1)
  expect(requests[0]?.url).toBe(
    'https://itunes.apple.com/lookup?id=77742591&entity=album&country=US',
  )
  expect(requests[0]?.init.redirect).toBe('manual')
  expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal)
})

test('Apple album lookup rejects track links, wrong hosts, unsafe URLs and wrong entity types without fetching', async () => {
  const requests: Array<string> = []

  const provider = new AppleMusicAlbumProvider(async (url) => {
    requests.push(url)

    return Response.json({ results: [album] })
  })

  for (const url of [
    `${source}?i=77742592`,
    'https://music.apple.com.evil.test/us/album/1/77742591',
    'http://music.apple.com/us/album/1/77742591',
    'https://user:password@music.apple.com/us/album/1/77742591',
    'https://music.apple.com:8443/us/album/1/77742591',
    'https://music.apple.com/us/song/name/77742591',
    'https://music.apple.com/us/album/1/not-an-id',
  ]) {
    expect(
      await Effect.runPromise(Effect.result(provider.fetchLinks({ url, entityType: 'album' }))),
    ).toMatchObject({ failure: { provider: 'apple_music', statusCode: 400 } })
  }

  expect(
    await Effect.runPromise(
      Effect.result(provider.fetchLinks({ url: source, entityType: 'track' })),
    ),
  ).toMatchObject({ failure: { statusCode: 400 } })
  expect(requests).toEqual([])
})

test('Apple metadata cannot substitute another release or unsafe artwork', async () => {
  for (const results of [
    [{ ...album, collectionId: 77760759 }],
    [{ ...album, collectionType: 'Artist' }],
    [{ ...album, collectionName: '' }],
    [{ ...album, artworkUrl100: 'http://127.0.0.1/cover' }],
    [{ ...album, artworkUrl100: 'https://mzstatic.com.evil.test/cover' }],
    [album, album],
  ]) {
    const provider = new AppleMusicAlbumProvider(async () => Response.json({ results }))
    expect(
      await Effect.runPromise(Effect.result(provider.fetchLinks({ url: source }))),
    ).toMatchObject({ failure: { statusCode: 502 } })
  }
})

test('Apple lookup reports missing, rate-limited, malformed and oversized responses as typed failures', async () => {
  for (const [response, statusCode] of [
    [Response.json({ results: [] }), 404],
    [new Response('', { status: 429 }), 429],
    [new Response('not JSON'), 502],
    [new Response('x'.repeat(65537)), 502],
  ] satisfies Array<[Response, number]>) {
    const provider = new AppleMusicAlbumProvider(async () => response)
    expect(
      await Effect.runPromise(Effect.result(provider.fetchLinks({ url: source }))),
    ).toMatchObject({ failure: { statusCode } })
  }
})

test('cancelling an Apple lookup aborts the in-flight response body read', async () => {
  const reading = Promise.withResolvers<void>()
  let aborted = false

  const provider = new AppleMusicAlbumProvider(async (_url, init) => {
    const signal = init.signal

    if (!signal) throw new Error('Expected caller signal')

    return new Response(
      new ReadableStream<Uint8Array>(
        {
          start(controller) {
            signal.addEventListener(
              'abort',
              () => {
                aborted = true
                controller.error(new Error('Cancelled fixture body'))
              },
              { once: true },
            )
          },
          pull() {
            reading.resolve()
          },
        },
        { highWaterMark: 0 },
      ),
    )
  })

  const fiber = Effect.runFork(provider.fetchLinks({ url: source }))
  await reading.promise
  await Effect.runPromise(Fiber.interrupt(fiber))
  expect(aborted).toBe(true)
})

test('Apple lookup diagnostics distinguish runtime request failures without logging raw exceptions', async () => {
  const logs: Array<string> = []

  const provider = new AppleMusicAlbumProvider(async () => {
    throw new TypeError('private exception detail')
  })

  const result = await Effect.runPromise(
    withTestLayer(
      Effect.result(provider.fetchLinks({ url: source })),
      Logger.layer([
        Logger.map(Logger.formatStructured, (entry) => {
          logs.push(JSON.stringify(entry))
        }),
      ]),
    ),
  )

  expect(result).toMatchObject({ failure: { statusCode: 503 } })
  expect(logs.join('\n')).toContain('request_type_error')
  expect(logs.join('\n')).not.toContain('private exception detail')
})
