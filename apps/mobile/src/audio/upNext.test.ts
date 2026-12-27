import { selectQueueView, type QueueTrackType } from '@gbfm/player'
import { Effect } from 'effect'
import { expect, test } from 'vitest'

import { clearUpNext } from './upNext'

const track = (id: string): QueueTrackType => ({
  id,
  title: id,
  slug: id,
  url: `https://media.example/${id}.mp3`,
  thumbnailUrl: null,
  type: 'mix',
})

const queueOf = (ids: ReadonlyArray<string>, currentIndex: number) => {
  let queue = { tracks: ids.map(track), currentIndex }

  const playback = {
    getSnapshot: () => ({
      queue: selectQueueView(queue),
      transport: {
        isInitialized: true,
        isLoaded: true,
        isPlaying: true,
        isBuffering: false,
        currentTime: 0,
        duration: 60,
      },
      volume: { volume: 100, isMuted: false },
    }),
    removeFromQueue: (index: number) =>
      Effect.sync(() => {
        queue = { ...queue, tracks: queue.tracks.filter((_, position) => position !== index) }
      }),
  }

  return {
    playback,
    ids: () => queue.tracks.map(({ id }) => id),
    current: () => queue.currentIndex,
  }
}

test('clearing what is next keeps the playing mix and the ones before it', async () => {
  const queue = queueOf(['played', 'playing', 'next', 'later'], 1)

  await Effect.runPromise(clearUpNext(queue.playback))

  expect(queue.ids()).toEqual(['played', 'playing'])
  expect(queue.current()).toBe(1)
})
