import { verify } from 'node:crypto'

import { Effect, Fiber, Logger, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import {
  appleMusicAlbum as album,
  appleMusicCredentials,
  appleMusicPublicKey,
} from '../test/apple-music.fixture'
import { withTestLayer } from '../test/effect'
import { AppleMusicAlbumProvider } from './apple-music-album.provider'

const source = 'https://music.apple.com/us/album/1/77742591'

test('Apple album lookup signs a short-lived developer token and pins the exact ID and storefront', async () => {
  const requests: Array<{ url: string; init: RequestInit }> = []

  const provider = new AppleMusicAlbumProvider(appleMusicCredentials, async (url, init) => {
    requests.push({ url, init })

    return Response.json({ data: [album] })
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
      thumbnailUrl: 'https://is1-ssl.mzstatic.com/image/cover/600x600bb.jpg',
    },
  })
  expect(requests).toHaveLength(1)
  expect(requests[0]?.url).toBe('https://api.music.apple.com/v1/catalog/us/albums/77742591')
  expect(requests[0]?.init.redirect).toBe('manual')
  expect(requests[0]?.init.signal).toBeInstanceOf(AbortSignal)
  const authorization = new Headers(requests[0]?.init.headers).get('Authorization')
  expect(authorization).toMatch(/^Bearer /)
  const parts = authorization?.slice(7).split('.')

  if (!parts?.[0] || !parts[1] || !parts[2]) throw new Error('Expected a signed developer token')

  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown))
  expect(decode(Buffer.from(parts[0], 'base64url').toString())).toEqual({
    alg: 'ES256',
    kid: 'BBBBBBBBBB',
  })

  const claims = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ iss: Schema.String, iat: Schema.Int, exp: Schema.Int })),
  )(Buffer.from(parts[1], 'base64url').toString())

  expect(claims.iss).toBe('AAAAAAAAAA')
  expect(claims.exp - claims.iat).toBe(330)
  expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000))
  expect(
    verify(
      'sha256',
      Buffer.from(`${parts[0]}.${parts[1]}`),
      { key: appleMusicPublicKey, dsaEncoding: 'ieee-p1363' },
      Buffer.from(parts[2], 'base64url'),
    ),
  ).toBe(true)
})

test('Apple album lookup rejects track links, wrong hosts, unsafe URLs and wrong entity types without fetching', async () => {
  const requests: Array<string> = []

  const provider = new AppleMusicAlbumProvider(appleMusicCredentials, async (url) => {
    requests.push(url)

    return Response.json({ data: [album] })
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
  for (const data of [
    [{ ...album, id: '77760759' }],
    [{ ...album, type: 'artists' }],
    [{ ...album, attributes: { ...album.attributes, name: '' } }],
    [{ ...album, attributes: { ...album.attributes, artwork: { url: 'http://127.0.0.1/cover' } } }],
    [
      {
        ...album,
        attributes: {
          ...album.attributes,
          artwork: { url: 'https://mzstatic.com.evil.test/cover' },
        },
      },
    ],
    [album, album],
  ]) {
    const provider = new AppleMusicAlbumProvider(appleMusicCredentials, async () =>
      Response.json({ data }),
    )

    expect(
      await Effect.runPromise(Effect.result(provider.fetchLinks({ url: source }))),
    ).toMatchObject({ failure: { statusCode: 502 } })
  }
})

test('Apple lookup reports missing, rate-limited, malformed and oversized responses as typed failures', async () => {
  for (const [response, statusCode] of [
    [Response.json({ data: [] }), 404],
    [new Response('', { status: 401 }), 401],
    [new Response('', { status: 403 }), 403],
    [new Response('', { status: 404 }), 404],
    [new Response('', { status: 429 }), 429],
    [new Response('not JSON'), 502],
    [new Response('x'.repeat(65537)), 502],
  ] satisfies Array<[Response, number]>) {
    const provider = new AppleMusicAlbumProvider(appleMusicCredentials, async () => response)
    expect(
      await Effect.runPromise(Effect.result(provider.fetchLinks({ url: source }))),
    ).toMatchObject({ failure: { statusCode } })
  }
})

test('cancelling an Apple lookup aborts the in-flight response body read', async () => {
  const reading = Promise.withResolvers<void>()
  let aborted = false

  const provider = new AppleMusicAlbumProvider(appleMusicCredentials, async (_url, init) => {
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

  const provider = new AppleMusicAlbumProvider(appleMusicCredentials, async () => {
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

test('missing or invalid signing credentials fail safely without making an HTTP request', async () => {
  const requests: Array<string> = []

  const logs: Array<string> = []

  for (const scenario of [
    { credentials: undefined, phase: 'configuration' },
    {
      credentials: {
        ...appleMusicCredentials,
        privateKey: Redacted.make('private invalid key detail'),
      },
      phase: 'key_import',
    },
  ]) {
    const provider = new AppleMusicAlbumProvider(scenario.credentials, async (url) => {
      requests.push(url)

      return Response.json({ data: [album] })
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

    expect(result).toMatchObject({
      failure: {
        provider: 'apple_music',
        statusCode: 503,
        message: expect.stringContaining(scenario.phase),
      },
    })
    expect(JSON.stringify(result)).not.toContain('private invalid key detail')
  }

  expect(requests).toEqual([])
  expect(logs.join('\n')).toContain('key_import')
  expect(logs.join('\n')).not.toContain('private invalid key detail')
})

test('signing failures report the safe sign phase without making an HTTP request', async () => {
  const requests: Array<string> = []
  const logs: Array<string> = []

  const provider = new AppleMusicAlbumProvider(
    appleMusicCredentials,
    async (url) => {
      requests.push(url)

      return Response.json({ data: [album] })
    },
    {
      importKey: crypto.subtle.importKey.bind(crypto.subtle),
      sign: async () => {
        throw new Error(
          `private signing detail: ${Redacted.value(appleMusicCredentials.privateKey)}`,
        )
      },
    },
  )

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

  expect(result).toMatchObject({
    failure: {
      provider: 'apple_music',
      statusCode: 503,
      message: 'Apple Music developer authentication unavailable (sign).',
    },
  })
  expect(requests).toEqual([])
  expect(logs.join('\n')).toContain('Apple Music developer authentication unavailable (sign).')

  for (const output of [JSON.stringify(result), logs.join('\n')]) {
    expect(output).not.toContain('private signing detail')
    expect(output).not.toContain(Redacted.value(appleMusicCredentials.privateKey))
  }
})
