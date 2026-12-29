import { PlayerStorage, type AudioStorageAdapter, type QueueTrackType } from '@gbfm/player'
import { Effect, ManagedRuntime } from 'effect'
import { expect, test } from 'vitest'

import { privateSafePlayerStorage, publicQueue } from './queuePrivacy'

test('drafts never reach the persisted queue and public current index remains correct', () => {
  const track = (id: string): QueueTrackType => ({
    id,
    title: id,
    slug: id,
    url: 'https://example.test/audio',
    thumbnailUrl: null,
    type: 'mix',
  })

  const tracks = [track('public-one'), track('draft'), track('public-two')]

  expect(publicQueue({ tracks, currentIndex: 2 }, new Set(['draft']))).toEqual({
    tracks: [tracks[0], tracks[2]],
    currentIndex: 1,
  })
  expect(publicQueue({ tracks, currentIndex: 1 }, new Set(['draft']))).toEqual({
    tracks: [tracks[0], tracks[2]],
    currentIndex: -1,
  })
})

test('draft queue metadata and position never reach the storage adapter', async () => {
  const values = new Map<string, string>()

  const adapter: AudioStorageAdapter = {
    read: async (key) => values.get(key) ?? null,
    write: async (key, value) => {
      values.set(key, value)
    },
    remove: async (key) => {
      values.delete(key)
    },
  }

  const track: QueueTrackType = {
    id: 'private-id',
    title: 'Private title',
    slug: 'private-slug',
    url: 'https://example.test/private-audio',
    thumbnailUrl: null,
    type: 'mix',
  }

  const layer = privateSafePlayerStorage(adapter, new Set([track.id]))
  const runtime = ManagedRuntime.make(layer)

  await runtime.runPromise(
    Effect.gen(function* () {
      const storage = yield* PlayerStorage
      yield* storage.saveQueue({ tracks: [track], currentIndex: 0 })
      yield* storage.savePosition(track.id, 20)
    }),
  )
  await runtime.dispose()

  expect([...values.values()].join(' ')).not.toContain('Private title')
  expect([...values.keys()].join(' ')).not.toContain(track.id)
  expect([...values.values()].join(' ')).not.toContain('private-audio')
})

test('a legacy persisted private source is removed before queue hydration for any identity', async () => {
  const publicTrack: QueueTrackType = {
    id: 'public',
    title: 'Public mix',
    slug: 'public',
    url: 'https://example.test/public.mp3',
    thumbnailUrl: null,
    type: 'mix',
  }

  const privateTrack: QueueTrackType = {
    id: 'private',
    title: 'Private title',
    slug: 'private',
    url: 'https://cdn.example.test/user-content/private/owner/audio/file.mp3',
    thumbnailUrl: null,
    type: 'mix',
  }

  const stored = JSON.stringify({ tracks: [privateTrack, publicTrack], currentIndex: 1 })

  const adapter: AudioStorageAdapter = {
    read: async (key) => (key === 'gbfm-audio-queue.json' ? stored : null),
    write: async () => {},
    remove: async () => {},
  }

  const runtime = ManagedRuntime.make(privateSafePlayerStorage(adapter, new Set()))

  const loaded = await runtime.runPromise(
    Effect.flatMap(PlayerStorage, (storage) => storage.loadQueue),
  )

  await runtime.dispose()

  expect(loaded).toEqual({ tracks: [publicTrack], currentIndex: 0 })
})
