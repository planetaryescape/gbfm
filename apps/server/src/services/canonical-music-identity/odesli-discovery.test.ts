import { Effect, Result } from 'effect'
import { expect, test } from 'vitest'

import { makeOdesliTrackDiscovery } from './odesli-discovery'

const payload = {
  entityUniqueId: 'spotify-track',
  linksByPlatform: {
    spotify: { url: 'https://open.spotify.com/track/Track123', entityUniqueId: 'spotify-track' },
    appleMusic: {
      url: 'https://music.apple.com/us/album/example/123?i=456',
      entityUniqueId: 'apple-track',
    },
  },
  entitiesByUniqueId: { 'spotify-track': { type: 'song' }, 'apple-track': { type: 'song' } },
}

test('returns bounded normalized cross-platform links only after verifying the source', async () => {
  let destination = ''

  const discover = makeOdesliTrackDiscovery(async (input, init) => {
    destination = input instanceof Request ? input.url : input.toString()
    expect(init?.redirect).toBe('manual')

    return Response.json(payload)
  })

  const result = await Effect.runPromise(discover({ sourceKey: 'spotify:track:Track123' }))

  expect(destination).toContain('https://api.song.link/v1-alpha.1/links?')
  expect(result).toHaveLength(1)
  expect(result[0]).toMatchObject({
    platform: 'apple_music',
    url: payload.linksByPlatform.appleMusic.url,
  })
  expect(result[0]?.sourceKey).toMatch(/^url:sha256:/)
})

test.each([undefined, 'album'])(
  'rejects a discovered target without a song entity: %s',
  async (type) => {
    const entitiesByUniqueId = type
      ? { ...payload.entitiesByUniqueId, 'apple-track': { type } }
      : { 'spotify-track': { type: 'song' } }

    const discover = makeOdesliTrackDiscovery(async () =>
      Response.json({ ...payload, entitiesByUniqueId }),
    )

    const result = await Effect.runPromise(
      discover({ sourceKey: 'spotify:track:Track123' }).pipe(Effect.result),
    )

    expect(Result.isFailure(result) && result.failure.reason).toBe('invalid_response')
  },
)

test('rejects mismatched source identity and oversized provider responses', async () => {
  const wrong = makeOdesliTrackDiscovery(async () =>
    Response.json({
      ...payload,
      linksByPlatform: {
        ...payload.linksByPlatform,
        spotify: {
          ...payload.linksByPlatform.spotify,
          url: 'https://open.spotify.com/track/Other123',
        },
      },
    }),
  )

  const mismatch = await Effect.runPromise(
    wrong({ sourceKey: 'spotify:track:Track123' }).pipe(Effect.result),
  )

  expect(Result.isFailure(mismatch) && mismatch.failure.reason).toBe('invalid_response')

  let cancelled = false

  const oversized = makeOdesliTrackDiscovery(
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024 + 1))
          },
          cancel() {
            cancelled = true
          },
        }),
      ),
  )

  const result = await Effect.runPromise(
    oversized({ sourceKey: 'spotify:track:Track123' }).pipe(Effect.result),
  )

  expect(Result.isFailure(result) && result.failure.reason).toBe('invalid_response')
  expect(cancelled).toBe(true)
})

test('rejects invalid UTF-8 before decoding provider JSON', async () => {
  const discover = makeOdesliTrackDiscovery(async () => new Response(new Uint8Array([0xc3, 0x28])))

  const result = await Effect.runPromise(
    discover({ sourceKey: 'spotify:track:Track123' }).pipe(Effect.result),
  )

  expect(Result.isFailure(result) && result.failure.reason).toBe('invalid_response')
})

test('interrupts the provider body on timeout and rejects an invalid source before fetch', async () => {
  let called = false
  let cancelled = false

  const discover = makeOdesliTrackDiscovery(async () => {
    called = true

    return new Response(
      new ReadableStream({
        pull() {},
        cancel() {
          cancelled = true
        },
      }),
    )
  }, 10)

  const invalid = await Effect.runPromise(
    discover({ sourceKey: 'url:untrusted' }).pipe(Effect.result),
  )

  expect(Result.isFailure(invalid) && invalid.failure.reason).toBe('invalid_input')
  expect(called).toBe(false)

  const timedOut = await Effect.runPromise(
    discover({ sourceKey: 'spotify:track:Track123' }).pipe(Effect.result),
  )

  expect(Result.isFailure(timedOut) && timedOut.failure.reason).toBe('unavailable')
  expect(cancelled).toBe(true)
})
