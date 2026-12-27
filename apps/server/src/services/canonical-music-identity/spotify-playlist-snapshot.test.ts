import { Effect, Result } from 'effect'
import { expect, test } from 'vitest'

import { makeSpotifyPlaylistSnapshot } from './spotify-playlist-snapshot'

const url = 'https://open.spotify.com/playlist/canonicalbuilder'

const playlist = {
  id: 'canonicalbuilder',
  snapshot_id: 'version-1',
  external_urls: { spotify: url },
  tracks: { total: 2 },
}

test('reads a bounded ordered Spotify page without fetching other pages', async () => {
  const calls: Array<{ offset: number; limit: number }> = []

  const read = makeSpotifyPlaylistSnapshot({
    getPlaylist: () => Effect.succeed(playlist),
    getPlaylistItems: (_id, options) =>
      Effect.sync(() => {
        calls.push(options)

        return {
          offset: 0,
          total: 2,
          items: [
            {
              is_local: false,
              track: {
                type: 'track',
                id: 'track123',
                name: 'One',
                external_urls: { spotify: 'https://open.spotify.com/track/track123' },
                artists: [{ name: 'Artist' }],
              },
            },
          ],
        }
      }),
  })

  const result = await Effect.runPromise(
    read({ sourceKey: 'spotify:playlist:canonicalbuilder', offset: 0, limit: 1 }),
  )

  expect(result).toMatchObject({
    snapshotVersion: 'version-1',
    total: 2,
    nextOffset: 1,
    items: [{ position: 0, kind: 'track', title: 'One', artistNames: ['Artist'] }],
  })
  expect(calls).toEqual([{ offset: 0, limit: 1 }])

  const missingVersion = await Effect.runPromise(
    read({ sourceKey: 'spotify:playlist:canonicalbuilder', offset: 1, limit: 1 }).pipe(
      Effect.result,
    ),
  )

  expect(Result.isFailure(missingVersion) && missingVersion.failure.reason).toBe('invalid_input')
  expect(calls).toEqual([{ offset: 0, limit: 1 }])

  const stale = await Effect.runPromise(
    read({
      sourceKey: 'spotify:playlist:canonicalbuilder',
      offset: 1,
      limit: 1,
      expectedSnapshotVersion: 'older-version',
    }).pipe(Effect.result),
  )

  expect(Result.isFailure(stale) && stale.failure.reason).toBe('changed')
  expect(calls).toEqual([{ offset: 0, limit: 1 }])
})

test('rejects snapshot races and cancels timed out provider work', async () => {
  let reads = 0

  const racing = makeSpotifyPlaylistSnapshot({
    getPlaylist: () =>
      Effect.sync(() => {
        reads++

        return { ...playlist, snapshot_id: reads === 1 ? 'version-1' : 'version-2' }
      }),
    getPlaylistItems: () => Effect.succeed({ offset: 0, total: 2, items: [] }),
  })

  const changed = await Effect.runPromise(
    racing({ sourceKey: 'spotify:playlist:canonicalbuilder', offset: 0, limit: 1 }).pipe(
      Effect.result,
    ),
  )

  expect(Result.isFailure(changed) && changed.failure.reason).toBe('changed')

  let interrupted = false

  const blocked = makeSpotifyPlaylistSnapshot(
    {
      getPlaylist: () =>
        Effect.never.pipe(
          Effect.ensuring(
            Effect.sync(() => {
              interrupted = true
            }),
          ),
        ),
      getPlaylistItems: () => Effect.never,
    },
    10,
  )

  const timeout = await Effect.runPromise(
    blocked({ sourceKey: 'spotify:playlist:canonicalbuilder', offset: 0, limit: 1 }).pipe(
      Effect.result,
    ),
  )

  expect(Result.isFailure(timeout) && timeout.failure.reason).toBe('unavailable')
  expect(interrupted).toBe(true)
})
