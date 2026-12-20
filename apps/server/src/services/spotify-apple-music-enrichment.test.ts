import { Effect, Redacted, type Schema } from 'effect'
import { FetchHttpClient } from 'effect/http'
import { describe, expect, test } from 'vitest'

import { appleMusicCredentials } from '../test/apple-music.fixture'
import { withTestLayer } from '../test/effect'
import {
  albumsByUpc,
  songsByIsrc,
  SpotifyAppleMusicEnrichment,
  spotifyAppleMusicEnrichmentLayer,
} from './spotify-apple-music-enrichment'
import type { SpotifySourceCandidate } from './spotify.service'

const song = {
  id: '123',
  type: 'songs',
  attributes: {
    name: 'Track',
    artistName: 'Artist',
    albumName: 'Album',
    isrc: 'GBUM71029604',
    durationInMillis: 240000,
    trackNumber: 1,
    url: 'https://music.apple.com/za/album/album/456?i=123',
  },
}

const album = {
  id: '456',
  type: 'albums',
  attributes: {
    name: 'Album',
    artistName: 'Artist',
    upc: '123456789012',
    url: 'https://music.apple.com/za/album/album/456',
  },
}

const trackCandidate: SpotifySourceCandidate = {
  platform: 'spotify',
  entityType: 'track',
  externalId: '4iV5W9uYEdYUVa79Axb7Rh',
  title: 'Track',
  artists: 'Artist',
  albumTitle: 'Album',
  durationMs: 240000,
  trackNumber: 1,
  isrc: 'GBUM71029604',
  url: 'https://open.spotify.com/track/4iV5W9uYEdYUVa79Axb7Rh',
  crossPlatformEnrichment: 'allowed',
}

const albumCandidate: SpotifySourceCandidate = {
  platform: 'spotify',
  entityType: 'album',
  externalId: '4iV5W9uYEdYUVa79Axb7Rh',
  title: 'Album',
  artists: 'Artist',
  upc: '123456789012',
  url: 'https://open.spotify.com/album/4iV5W9uYEdYUVa79Axb7Rh',
  crossPlatformEnrichment: 'allowed',
}

const lookup = (
  candidate: SpotifySourceCandidate,
  body: typeof Schema.Json.Type,
  credentials = appleMusicCredentials,
  status = 200,
) => {
  const requests: Array<{ url: string; redirect: string | undefined; authorized: boolean }> = []

  const transport: typeof globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({
        url: input instanceof Request ? input.url : input.toString(),
        redirect: init?.redirect,
        authorized: new Headers(init?.headers).get('Authorization')?.startsWith('Bearer ') ?? false,
      })

      return Response.json(body, { status })
    },
    { preconnect() {} },
  )

  const result = Effect.runPromise(
    withTestLayer(
      Effect.gen(function* () {
        const enrichment = yield* SpotifyAppleMusicEnrichment

        return yield* enrichment.lookup(candidate)
      }),
      spotifyAppleMusicEnrichmentLayer(credentials),
    ).pipe(Effect.provideService(FetchHttpClient.Fetch, transport)),
  )

  return { result, requests }
}

describe('Spotify Apple Music enrichment', () => {
  test('uses authenticated ZA ISRC lookup and compatible edition metadata', async () => {
    const { result, requests } = lookup(trackCandidate, { data: [song] })
    expect(await result).toMatchObject({
      platform: 'apple_music',
      url: song.attributes.url,
      metadata: {
        confidence: 'exact_isrc',
        storefront: 'za',
        matchedIdentifiers: { isrc: trackCandidate.isrc },
      },
    })
    expect(requests).toEqual([
      {
        url: 'https://api.music.apple.com/v1/catalog/za/songs?filter%5Bisrc%5D=GBUM71029604',
        redirect: 'manual',
        authorized: true,
      },
    ])
  })

  test.each([
    { data: [] },
    {
      data: [
        song,
        {
          ...song,
          id: '789',
          attributes: { ...song.attributes, url: 'https://music.apple.com/za/song/789' },
        },
      ],
    },
    { data: [song], next: '/v1/catalog/za/songs?offset=25' },
    { data: [{ ...song, attributes: { ...song.attributes, isrc: 'USRC17607839' } }] },
    { data: [{ ...song, attributes: { ...song.attributes, name: 'Track (Remix)' } }] },
    { data: [{ ...song, attributes: { ...song.attributes, artistName: 'Someone Else' } }] },
    { data: [{ ...song, attributes: { ...song.attributes, albumName: 'Album Deluxe' } }] },
    { data: [{ ...song, attributes: { ...song.attributes, durationInMillis: 250000 } }] },
    { data: [{ ...song, attributes: { ...song.attributes, trackNumber: 2 } }] },
    {
      data: [
        { ...song, attributes: { ...song.attributes, url: 'https://music.apple.com/us/song/123' } },
      ],
    },
    {
      data: [
        { ...song, attributes: { ...song.attributes, url: 'https://music.apple.com/za/song/999' } },
      ],
    },
    {
      data: [{ ...song, attributes: { ...song.attributes, url: 'https://evil.test/za/song/123' } }],
    },
    { data: [{ id: '123', type: 'songs' }] },
  ])('omits unsafe, ambiguous, incomplete or incompatible song response %#', async (body) => {
    expect(await lookup(trackCandidate, body).result).toBeNull()
  })

  test('uses exact UPC plus title/artist for an album', async () => {
    const { result, requests } = lookup(albumCandidate, { data: [album] })
    expect(await result).toMatchObject({
      url: album.attributes.url,
      metadata: { confidence: 'exact_upc', matchedIdentifiers: { upc: '123456789012' } },
    })
    expect(requests[0]?.url).toBe(
      'https://api.music.apple.com/v1/catalog/za/albums?filter%5Bupc%5D=123456789012',
    )
  })

  test.each([
    {
      data: [
        album,
        {
          ...album,
          id: '789',
          attributes: { ...album.attributes, url: 'https://music.apple.com/za/album/album/789' },
        },
      ],
    },
    { data: [album], next: '/next' },
    { data: [{ ...album, attributes: { ...album.attributes, upc: '123456789013' } }] },
    { data: [{ ...album, attributes: { ...album.attributes, name: 'Album Deluxe' } }] },
    { data: [{ ...album, attributes: { ...album.attributes, artistName: 'Other' } }] },
    {
      data: [
        {
          ...album,
          attributes: { ...album.attributes, url: 'https://music.apple.com/za/album/other/789' },
        },
      ],
    },
  ])('does not guess an album edition %#', async (body) => {
    expect(await lookup(albumCandidate, body).result).toBeNull()
  })

  test('accepts the same UPC represented as a zero-padded GTIN', async () => {
    const padded = { ...album, attributes: { ...album.attributes, upc: '00123456789012' } }
    expect(await lookup(albumCandidate, { data: [padded] }).result).toMatchObject({
      url: album.attributes.url,
    })
  })

  test('keeps only the exact UPC when Apple also returns a related edition', async () => {
    const related = {
      ...album,
      id: '789',
      attributes: {
        ...album.attributes,
        upc: '123456789013',
        url: 'https://music.apple.com/za/album/album/789',
      },
    }

    expect(await lookup(albumCandidate, { data: [related, album] }).result).toMatchObject({
      url: album.attributes.url,
    })
  })

  test.each([302, 401, 403, 404, 429, 500])('fails softly on HTTP %i', async (status) => {
    expect(await lookup(trackCandidate, {}, appleMusicCredentials, status).result).toBeNull()
  })

  test('fails softly on malformed signing credentials without contacting Apple', async () => {
    const { result, requests } = lookup(
      trackCandidate,
      {},
      {
        ...appleMusicCredentials,
        privateKey: Redacted.make('invalid fixture key'),
      },
    )

    expect(await result).toBeNull()
    expect(requests).toEqual([])
  })

  test('does not enrich playlists or missing identifiers and metadata', async () => {
    for (const candidate of [
      { ...trackCandidate, isrc: undefined },
      { ...trackCandidate, albumTitle: undefined },
      { ...albumCandidate, upc: undefined },
      {
        platform: 'spotify',
        entityType: 'playlist',
        externalId: 'playlist',
        title: 'Playlist',
        url: 'https://open.spotify.com/playlist/playlist',
        crossPlatformEnrichment: 'forbidden',
      } satisfies SpotifySourceCandidate,
    ]) {
      const { result, requests } = lookup(candidate, { data: [song] })
      expect(await result).toBeNull()
      expect(requests).toEqual([])
    }
  })

  test('missing credentials produces no enrichment', async () => {
    const result = await Effect.runPromise(
      withTestLayer(
        Effect.gen(function* () {
          const enrichment = yield* SpotifyAppleMusicEnrichment

          return yield* enrichment.lookup(trackCandidate)
        }),
        spotifyAppleMusicEnrichmentLayer(undefined),
      ),
    )

    expect(result).toBeNull()
  })

  test('transport failure is optional enrichment failure', async () => {
    const transport: typeof globalThis.fetch = Object.assign(
      () => Promise.reject(new TypeError('offline')),
      { preconnect() {} },
    )

    const result = await Effect.runPromise(
      withTestLayer(
        Effect.gen(function* () {
          const enrichment = yield* SpotifyAppleMusicEnrichment

          return yield* enrichment.lookup(trackCandidate)
        }),
        spotifyAppleMusicEnrichmentLayer(appleMusicCredentials),
      ).pipe(Effect.provideService(FetchHttpClient.Fetch, transport)),
    )

    expect(result).toBeNull()
  })

  test('identifier-only public lookups never accept arbitrary URLs', async () => {
    const token = Effect.succeed(Redacted.make('fixture-token'))

    for (const effect of [
      albumsByUpc('https://evil.test', token).pipe(Effect.asVoid),
      songsByIsrc('https://evil.test', token).pipe(Effect.asVoid),
    ]) {
      const result = await Effect.runPromise(
        withTestLayer(effect.pipe(Effect.result), FetchHttpClient.layer),
      )

      expect(result._tag).toBe('Failure')
    }
  })
})
