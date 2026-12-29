import type { AudioPlaybackController, PlaybackSnapshot } from '@gbfm/player'
import { Effect } from 'effect'

export const upNextStart = (queue: Pick<PlaybackSnapshot['queue'], 'currentIndex'>): number =>
  queue.currentIndex + 1

export const clearUpNext = Effect.fn('NowPlaying.clearUpNext')(function* (
  playback: Pick<AudioPlaybackController, 'getSnapshot' | 'removeFromQueue'>,
) {
  const { queue } = playback.getSnapshot()

  for (let index = queue.tracks.length - 1; index >= upNextStart(queue); index--)
    yield* playback.removeFromQueue(index)
})
