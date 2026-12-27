import { Playlists, SpotifyHttpError } from '@planetaryescape/opensound'
import { Context, Effect, Layer, Redacted, Result } from 'effect'
import { expect, test } from 'vitest'

import { parseMusicSource } from './music-source'
import { makeSpotifySnapshotProvider } from './spotify-snapshot'

test('omits absent optional metadata from the normalized source snapshot', async () => {
  const url = 'https://open.spotify.com/playlist/abc123'

  const provider = makeSpotifySnapshotProvider(
    { getTrack: () => Effect.never },
    {
      getPlaylist: () =>
        Effect.succeed({
          id: 'abc123',
          name: 'Playlist',
          description: null,
          external_urls: { spotify: url },
        }),
    },
  )

  const source = await Effect.runPromise(parseMusicSource(url, 'playlist'))
  const result = await Effect.runPromise(provider.readSource({ source, entityType: 'playlist' }))

  expect(result).toEqual({ entityType: 'playlist', sourceUrl: url, title: 'Playlist' })
})

test('preserves a not-found provider outcome without leaking the response', async () => {
  const provider = makeSpotifySnapshotProvider(
    {
      getTrack: () =>
        Effect.fail(
          new SpotifyHttpError({
            status: 404,
            method: 'GET',
            url: 'https://api.spotify.com/v1/tracks/abc123',
            body: 'sensitive provider content',
          }),
        ),
    },
    { getPlaylist: () => Effect.never },
  )

  const source = await Effect.runPromise(
    parseMusicSource('https://open.spotify.com/track/abc123', 'track'),
  )

  const result = await Effect.runPromise(
    provider.readSource({ source, entityType: 'track' }).pipe(Effect.result),
  )

  expect(Result.isFailure(result) && result.failure._tag).toBe('MusicIdentityProviderRejected')
  expect(Result.isFailure(result) && 'reason' in result.failure && result.failure.reason).toBe(
    'not_found',
  )
  expect(JSON.stringify(result)).not.toContain('sensitive provider content')
})

import {
  makeBoundedSpotifyFetch,
  makeBoundedSpotifyLayer,
  makeBoundedSpotifySnapshots,
  MAX_SPOTIFY_METADATA_BYTES,
} from './spotify-bounded-transport'

test('composes the SDK and bounded fetch into a usable track snapshot', async () => {
  const url = 'https://open.spotify.com/track/abc123'

  const artist = {
    external_urls: { spotify: 'https://open.spotify.com/artist/artist1' },
    href: 'https://api.spotify.com/v1/artists/artist1',
    id: 'artist1',
    name: 'Artist',
    type: 'artist',
    uri: 'spotify:artist:artist1',
  }

  const album = {
    album_type: 'album',
    artists: [artist],
    external_urls: { spotify: 'https://open.spotify.com/album/album1' },
    href: 'https://api.spotify.com/v1/albums/album1',
    id: 'album1',
    images: [],
    name: 'Album',
    release_date: '2020',
    release_date_precision: 'year',
    total_tracks: 1,
    type: 'album',
    uri: 'spotify:album:album1',
  }

  const fetcher = async (input: string | URL | Request) => {
    const requestUrl = input instanceof Request ? input.url : input.toString()

    if (requestUrl.startsWith('https://accounts.spotify.com/'))
      return Response.json({ access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })

    return Response.json({
      album,
      artists: [artist],
      disc_number: 1,
      duration_ms: 1000,
      explicit: false,
      external_ids: {},
      external_urls: { spotify: url },
      href: 'https://api.spotify.com/v1/tracks/abc123',
      id: 'abc123',
      name: 'Track',
      popularity: 1,
      preview_url: null,
      track_number: 1,
      type: 'track',
      uri: 'spotify:track:abc123',
      is_local: false,
    })
  }

  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const provider = yield* makeBoundedSpotifySnapshots(
          { clientId: 'test', clientSecret: Redacted.make('test') },
          fetcher,
        )

        const source = yield* parseMusicSource(url, 'track')

        return yield* provider.metadata.prepareSnapshot({
          target: {
            entityType: 'track',
            entityId: 't',
            expectedRevision: 0,
            overwriteFields: ['title'],
          },
          source,
          mode: 'refresh',
        })
      }),
    ),
  )

  expect(result).toMatchObject({
    entityType: 'track',
    sourceUrl: url,
    title: 'Track',
    artistNames: ['Artist'],
  })
})

test('bounds the response stream before the real Spotify SDK can decode it', async () => {
  let cancelled = false
  let requests = 0

  const transport = makeBoundedSpotifyLayer(
    { clientId: 'test', clientSecret: Redacted.make('test') },
    async (input) => {
      requests++
      const url = input instanceof Request ? input.url : input.toString()

      if (url.startsWith('https://accounts.spotify.com/'))
        return Response.json({ access_token: 'test-token', token_type: 'Bearer', expires_in: 3600 })

      return new Response(
        new ReadableStream({
          pull(controller) {
            controller.enqueue(new Uint8Array(MAX_SPOTIFY_METADATA_BYTES + 1))
          },
          cancel() {
            cancelled = true
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      )
    },
  )

  const result = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(transport)

        return yield* Context.get(context, Playlists).getPlaylist('abc123').pipe(Effect.result)
      }),
    ),
  )

  expect(Result.isFailure(result)).toBe(true)
  expect(cancelled).toBe(true)
  expect(requests).toBe(2)
})

test('rejects redirects, disallowed destinations and aborts pending body reads', async () => {
  let calls = 0

  const redirect = makeBoundedSpotifyFetch(async () => {
    calls++

    return new Response(null, { status: 302, headers: { location: 'https://example.test/' } })
  })

  await expect(redirect('https://api.spotify.com/v1/tracks/abc123')).rejects.toThrow()
  await expect(redirect('https://example.test/')).rejects.toThrow()
  expect(calls).toBe(1)

  let cancelled = false

  const bounded = makeBoundedSpotifyFetch(
    async () =>
      new Response(
        new ReadableStream({
          pull() {},
          cancel() {
            cancelled = true
          },
        }),
      ),
  )

  const controller = new AbortController()
  const pending = bounded('https://api.spotify.com/v1/tracks/abc123', { signal: controller.signal })
  await Promise.resolve()
  controller.abort()
  await expect(pending).rejects.toThrow()
  expect(cancelled).toBe(true)
})
