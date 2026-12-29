import { Api } from '@gbfm/api/api'
import { Cause, Effect, Exit, Option, Predicate } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiClient, HttpApiError } from 'effect/http-api'
import { expect, test } from 'vitest'

import { findMusicDetailsWith } from './musicDetails'
import { deletePileEntryWith, editPileEntryWith, type PileEntry } from './pile'

const entry: PileEntry = {
  id: 'entry',
  url: 'https://soundcloud.com/artist/set',
  platform: 'soundcloud',
  embedUrl: null,
  title: 'Saved set',
  notes: 'Private note',
  status: 'to-listen',
  published: false,
  version: 'revision:7',
}

test('pile edits preserve private fields and send the observed version, refusing unversioned changes', async () => {
  const payloads: Array<unknown> = []

  const httpClient = HttpClient.make((request) => {
    if (Predicate.isTagged(request.body, 'Uint8Array'))
      payloads.push(JSON.parse(new TextDecoder().decode(request.body.body)))

    return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json({ success: true })))
  })

  const client = await Effect.runPromise(
    HttpApiClient.group(Api, { group: 'listening', baseUrl: 'https://fixture.test', httpClient }),
  )

  await Effect.runPromise(editPileEntryWith(client, entry, { status: 'listened' }))
  expect(payloads).toEqual([
    {
      expectedVersion: 'revision:7',
      title: 'Saved set',
      notes: 'Private note',
      status: 'listened',
      published: false,
    },
  ])
  const { version: _version, ...unversioned } = entry
  const rejected = await Effect.runPromiseExit(deletePileEntryWith(client, unversioned))
  expect(
    Option.exists(
      Exit.isFailure(rejected) ? Cause.findErrorOption(rejected.cause) : Option.none(),
      (error) => Predicate.isTagged(error, 'LibraryConflict'),
    ),
  ).toBe(true)
  expect(payloads).toHaveLength(1)
})

test('an expired session remains distinguishable from a failed connection', async () => {
  const httpClient = HttpClient.make((request) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json(new HttpApiError.Unauthorized(), { status: 401 }),
      ),
    ),
  )

  const client = await Effect.runPromise(
    HttpApiClient.group(Api, { group: 'listening', baseUrl: 'https://fixture.test', httpClient }),
  )

  const result = await Effect.runPromiseExit(editPileEntryWith(client, entry, { published: true }))
  expect(
    Option.exists(
      Exit.isFailure(result) ? Cause.findErrorOption(result.cause) : Option.none(),
      (error) => Predicate.isTagged(error, 'LibrarySessionExpired'),
    ),
  ).toBe(true)
})

test('link enrichment uses supported public providers and never invents metadata for other links', async () => {
  const requests: Array<string> = []

  const httpClient = HttpClient.make((request) => {
    requests.push(request.url)

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({
          title: 'Fixture record',
          artist: 'Fixture artist',
          platform: 'spotify',
          url: 'https://open.spotify.com/album/1234567890123456789012',
          thumbnailUrl: 'https://fixture.test/art.jpg',
        }),
      ),
    )
  })

  const details = await Effect.runPromise(
    findMusicDetailsWith(
      httpClient,
      'https://fixture.test',
      'https://open.spotify.com/album/1234567890123456789012',
    ),
  )

  expect(details).toEqual({
    title: 'Fixture record',
    artist: 'Fixture artist',
    artworkUrl: 'https://fixture.test/art.jpg',
  })

  for (const link of [
    'https://example.com/music',
    'https://open.spotify.com/playlist/1234567890123456789012',
  ])
    expect(
      await Effect.runPromise(findMusicDetailsWith(httpClient, 'https://fixture.test', link)),
    ).toBeNull()
  expect(requests).toEqual(['https://fixture.test/api/spotify/enrich'])
})

test('treats blank provider artwork as no artwork', async () => {
  for (const thumbnailUrl of ['', '   ']) {
    const httpClient = HttpClient.make((request) =>
      Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            title: 'Fixture record',
            artist: 'Fixture artist',
            platform: 'bandcamp',
            url: 'https://artist.bandcamp.com/album/night-vigil',
            thumbnailUrl,
          }),
        ),
      ),
    )

    const details = await Effect.runPromise(
      findMusicDetailsWith(
        httpClient,
        'https://fixture.test',
        'https://artist.bandcamp.com/album/night-vigil',
      ),
    )

    expect(details).toEqual({
      title: 'Fixture record',
      artist: 'Fixture artist',
      artworkUrl: null,
    })
  }
})
