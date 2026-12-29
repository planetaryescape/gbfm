import { Effect, Fiber, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { readLibraryPlaylist } from './library-playlist'
import type { MusicKitInstance } from './sdk'

const path = '/v1/me/library/playlists/fixture-playlist/tracks'

const song = (id: string, catalogId?: string) => ({
  id,
  type: 'library-songs',
  attributes: {
    name: `Track ${id}`,
    artistName: 'Fixture artist',
    ...(catalogId ? { playParams: { catalogId } } : null),
  },
})

const video = { id: 'video-1', type: 'library-music-videos', attributes: { name: 'Video' } }

const response = (data: ReadonlyArray<unknown>, next?: string, total?: number) => ({
  data: {
    data,
    ...(next === undefined ? null : { next }),
    ...(total === undefined ? null : { meta: { total } }),
  },
})

const fixture = (
  request: (
    path: string,
    options: { readonly fetchOptions: RequestInit } | undefined,
  ) => Promise<{ readonly data: unknown } | void>,
) => {
  const calls: Array<string> = []
  let authorized = true

  const music: Pick<MusicKitInstance, 'isAuthorized' | 'api'> = {
    get isAuthorized() {
      return authorized
    },
    api: {
      music: (requested, _query, options) => {
        calls.push(requested)

        return request(requested, options)
      },
    },
  }

  return { music, calls, unauthorize: () => (authorized = false) }
}

describe('MusicKit library playlist reader', () => {
  it('reads all pages in order, retaining duplicates, library-only songs and videos', async () => {
    const source = fixture(async (requested) => {
      if (!requested.includes('offset='))
        return response([song('one', 'catalog-one'), song('local')], `${path}?offset=2`, 4)

      return response([song('one', 'catalog-one'), video], undefined, 4)
    })

    const entries = await Effect.runPromise(readLibraryPlaylist(source.music, 'fixture-playlist'))
    expect(source.calls).toEqual([`${path}?limit=100`, `${path}?limit=100&offset=2`])
    expect(entries).toEqual([
      {
        libraryId: 'one',
        kind: 'song',
        title: 'Track one',
        artist: 'Fixture artist',
        catalogId: 'catalog-one',
      },
      {
        libraryId: 'local',
        kind: 'song',
        title: 'Track local',
        artist: 'Fixture artist',
        catalogId: null,
      },
      {
        libraryId: 'one',
        kind: 'song',
        title: 'Track one',
        artist: 'Fixture artist',
        catalogId: 'catalog-one',
      },
      { libraryId: 'video-1', kind: 'music-video', title: 'Video', artist: null, catalogId: null },
    ])
  })

  it.each([
    'https://evil.example/v1/me/library/playlists/fixture-playlist/tracks?offset=2',
    '//evil.example/v1/me/library/playlists/fixture-playlist/tracks?offset=2',
    '/v1/me/library/playlists/other/tracks?offset=2',
    `${path}?offset=2&other=secret`,
    `${path}?offset=2&offset=3`,
    `${path}?offset=2&limit=101`,
  ])('rejects an unsafe continuation without requesting it', async (next) => {
    const source = fixture(async () => response([song('one')], next))

    const result = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, 'fixture-playlist')),
    )

    expect(Result.isFailure(result) && result.failure.reason).toBe('pagination')
    expect(source.calls).toEqual([`${path}?limit=100`])
  })

  it('rejects a pagination cycle without returning a partial playlist', async () => {
    const source = fixture(async () => response([song('one')], `${path}?offset=1`))

    const result = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, 'fixture-playlist')),
    )

    expect(Result.isFailure(result) && result.failure.reason).toBe('pagination')
    expect(source.calls).toHaveLength(2)
  })

  it('fails explicitly at the page limit rather than returning a prefix', async () => {
    let count = 0
    const source = fixture(async () => response([song('one')], `${path}?offset=${++count}`))

    const result = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, 'fixture-playlist')),
    )

    expect(Result.isFailure(result) && result.failure.reason).toBe('pagination')
    expect(source.calls).toHaveLength(100)
  })

  it.each([
    response([song('one')], undefined, 2),
    response([], `${path}?offset=2`),
    response(Array.from({ length: 101 }, () => song('one'))),
  ])('rejects an incomplete or invalid page', async (value) => {
    const source = fixture(async () => value)

    const result = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, 'fixture-playlist')),
    )

    expect(Result.isFailure(result) && result.failure.reason).toBe('pagination')
  })

  it('rejects malformed responses and sanitizes provider failures', async () => {
    const malformed = fixture(async () => ({ data: { data: [{ id: 'bad' }] } }))

    const failed = fixture(async () => {
      throw new Error('private token and playlist')
    })

    const badResult = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(malformed.music, 'fixture-playlist')),
    )

    const failedResult = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(failed.music, 'fixture-playlist')),
    )

    expect(Result.isFailure(badResult) && badResult.failure.reason).toBe('response')
    expect(Result.isFailure(failedResult) && failedResult.failure.reason).toBe('request')
    expect(JSON.stringify(failedResult)).not.toContain('private token')
  })

  it('never requests an invalid ID or an unauthorized session', async () => {
    const source = fixture(async () => response([]))

    const invalid = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, '../other')),
    )

    source.unauthorize()

    const unauthorized = await Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, 'fixture-playlist')),
    )

    expect(Result.isFailure(invalid) && invalid.failure.reason).toBe('invalid-id')
    expect(Result.isFailure(unauthorized) && unauthorized.failure.reason).toBe('unauthorized')
    expect(source.calls).toEqual([])
  })

  it('rejects a response after authorization is lost', async () => {
    const pending = Promise.withResolvers<{ readonly data: unknown }>()
    const started = Promise.withResolvers<void>()

    const source = fixture(() => {
      started.resolve()

      return pending.promise
    })

    const result = Effect.runPromise(
      Effect.result(readLibraryPlaylist(source.music, 'fixture-playlist')),
    )

    await started.promise
    source.unauthorize()
    pending.resolve(response([song('one')]))
    const settled = await result
    expect(Result.isFailure(settled) && settled.failure.reason).toBe('unauthorized')
  })

  it('aborts an in-flight request when its owning fiber is interrupted', async () => {
    const started = Promise.withResolvers<AbortSignal>()

    const source = fixture((_path, options) => {
      const signal = options?.fetchOptions.signal

      if (!signal) throw new Error('Missing signal')
      started.resolve(signal)

      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }),
      )
    })

    const fiber = Effect.runFork(readLibraryPlaylist(source.music, 'fixture-playlist'))
    const signal = await started.promise
    await Effect.runPromise(Fiber.interrupt(fiber))
    expect(signal.aborted).toBe(true)
    expect(source.calls).toHaveLength(1)
  })

  it('does not request another page when an interrupted SDK call ignores cancellation', async () => {
    const pending = Promise.withResolvers<{ readonly data: unknown }>()
    const started = Promise.withResolvers<void>()

    const source = fixture(() => {
      started.resolve()

      return pending.promise
    })

    const fiber = Effect.runFork(readLibraryPlaylist(source.music, 'fixture-playlist'))
    await started.promise
    await Effect.runPromise(Fiber.interrupt(fiber))
    pending.resolve(response([song('one')], `${path}?offset=1`))
    await Promise.resolve()
    expect(source.calls).toHaveLength(1)
  })
})
