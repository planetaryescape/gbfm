import type { PlaybackSnapshot, QueueTrackType } from '@gbfm/player'
import { Effect, Redacted } from 'effect'
import { expect, test } from 'vitest'

import { removeFailedPrivateTrack, removeStalePrivateTracks } from './privateQueueScope'

const track = (id: string): QueueTrackType => ({
  id,
  title: id,
  slug: id,
  url: `https://example.test/${id}`,
  thumbnailUrl: null,
  type: 'mix',
})

test('same-account token replacement removes queued private tracks before current', async () => {
  const current = track('private-current')
  const queued = track('private-queued')
  const publicTrack = track('public')
  const events: Array<string> = []

  let snapshot: PlaybackSnapshot = {
    queue: { tracks: [current, queued, publicTrack], currentIndex: 0, current },
    transport: {
      isInitialized: true,
      isLoaded: true,
      isPlaying: true,
      isBuffering: false,
      currentTime: 12,
      duration: 30,
    },
    volume: { volume: 100, isMuted: false },
  }

  const playback = {
    getSnapshot: () => snapshot,
    pause: Effect.sync(() => {
      events.push('pause')
    }),
    removeFromQueue: (index: number) =>
      Effect.sync(() => {
        const removed = snapshot.queue.tracks[index]
        const tracks = snapshot.queue.tracks.filter((_, position) => position !== index)

        events.push(`remove:${removed?.id}`)
        snapshot = {
          ...snapshot,
          queue: { tracks, currentIndex: tracks.length > 0 ? 0 : -1, current: tracks[0] ?? null },
        }
      }),
  }

  const owners = new Map([
    ['private-current', { identity: 'owner', token: Redacted.make('old-token') }],
    ['private-queued', { identity: 'owner', token: Redacted.make('old-token') }],
  ])

  await Effect.runPromise(
    removeStalePrivateTracks(playback, owners, 'owner', 'new-token', () => true),
  )
  expect(events).toEqual(['remove:private-queued', 'pause', 'remove:private-current'])
  expect(snapshot.queue.tracks).toEqual([publicTrack])
})

test('a superseded cleanup does not mutate the next account queue', async () => {
  let removed = false

  const playback = {
    getSnapshot: () => {
      throw new Error('superseded cleanup must not inspect the queue')
    },
    pause: Effect.void,
    removeFromQueue: () =>
      Effect.sync(() => {
        removed = true
      }),
  }

  const owners = new Map([['private', { identity: 'owner', token: Redacted.make('old-token') }]])

  await Effect.runPromise(
    removeStalePrivateTracks(playback, owners, 'owner', 'new-token', () => false),
  )
  expect(removed).toBe(false)
})

test.each(['already-stale', 'account-replaced', 'track-replaced'])(
  'a failed private source cannot remove a replacement queue: %s',
  async (replacement) => {
    const failed = track('failed')
    let current = failed
    let active = replacement !== 'already-stale'
    let removed = false
    let paused = false

    const playback = {
      getSnapshot: () => ({
        queue: { tracks: [current], currentIndex: 0, current },
        transport: {
          isInitialized: true,
          isLoaded: true,
          isPlaying: true,
          isBuffering: false,
          currentTime: 0,
          duration: 30,
        },
        volume: { volume: 100, isMuted: false },
      }),
      pause: Effect.sync(() => {
        paused = true

        if (replacement === 'account-replaced') active = false

        if (replacement === 'track-replaced') current = { ...failed, id: 'replacement' }
      }),
      removeFromQueue: () =>
        Effect.sync(() => {
          removed = true
        }),
    }

    await Effect.runPromise(removeFailedPrivateTrack(playback, failed.url, () => active))
    expect(removed).toBe(false)
    expect(paused).toBe(replacement !== 'already-stale')
    expect(playback.getSnapshot().queue.current).toBe(current)
  },
)
