import { createAudioStorage } from '@gbfm/player'
import { Effect } from 'effect'
import { expect, test } from 'vitest'

import { publicQueue } from './queuePrivacy'
import { isPrivateTrack, type PlayableAudio, toQueueTrack } from './queueTrack'

const mix: PlayableAudio = {
  id: 'mix-fixture',
  slug: 'mix-fixture',
  title: 'gb#12',
  description: null,
  thumbnailUrl: 'https://example.test/cover.jpg',
  content: ':::tracklist\n- 00:05 Artist One - First\n- 03:24 Unsplit title\n:::',
  draft: false,
  tags: null,
  type: 'mix',
  url: 'https://example.test/mix.mp3',
  showId: null,
  episodeNumber: null,
  playCount: 0,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
  creators: [{ id: 'host', name: 'Host', username: 'host' }],
  artists: [{ id: 'artist', name: 'Artist', username: 'artist' }],
}

test('the saved queue keeps parsed track times and artists across hydration', async () => {
  const track = toQueueTrack(mix)
  const files = new Map<string, string>()

  const storage = createAudioStorage({
    read: (key) => Promise.resolve(files.get(key) ?? null),
    write: (key, value) => {
      files.set(key, value)

      return Promise.resolve()
    },
    remove: (key) => {
      files.delete(key)

      return Promise.resolve()
    },
  })

  await Effect.runPromise(
    storage.saveQueue(publicQueue({ tracks: [track], currentIndex: 0 }, new Set())),
  )
  const hydrated = await Effect.runPromise(storage.loadQueue())

  expect(hydrated?.tracks[0]?.tracklist).toEqual([
    { artist: 'Artist One', title: 'First', timestamp: 5 },
    { title: 'Unsplit title', timestamp: 204 },
  ])
  expect(hydrated?.tracks[0]?.creators?.[0]?.name).toBe('Artist')
})

test('draft metadata never reaches the saved queue, including its tracklist', () => {
  const draft = { ...mix, draft: true }
  const track = toQueueTrack(draft)

  expect(isPrivateTrack(draft)).toBe(true)
  expect(track.thumbnailUrl).toBeNull()
  expect(publicQueue({ tracks: [track], currentIndex: 0 }, new Set([draft.id]))).toEqual({
    tracks: [],
    currentIndex: -1,
  })
})

test('a private source is private even before the draft flag is available', () => {
  const privateMix = {
    ...mix,
    url: 'https://example.test/user-content/private/owner/audio/file.mp3',
  }

  expect(isPrivateTrack(privateMix)).toBe(true)
  expect(toQueueTrack(privateMix).thumbnailUrl).toBeNull()
})
