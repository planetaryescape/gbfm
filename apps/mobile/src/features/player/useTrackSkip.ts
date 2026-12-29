import type { TracklistEntryValue } from '@gbfm/rich-content/tracklist'
import { Effect } from 'effect'
import { useCallback, useRef } from 'react'

import { useNowPlaying } from '@/audio/NowPlayingProvider'

import { skipBack, skipForward, SkipTarget } from './trackSkip'

export function useTrackSkip(tracks: ReadonlyArray<TracklistEntryValue>) {
  const { currentTime, duration, queue, seekTo, skipNext, skipPrevious } = useNowPlaying()
  const pending = useRef<{ readonly seconds: number } | null>(null)

  const jumpTo = useCallback(
    (seconds: number) => {
      const request = { seconds }
      pending.current = request

      void seekTo(seconds)
        .catch(() => {
          Effect.runFork(Effect.logError('Unable to seek audio'))
        })
        .finally(() => {
          if (pending.current === request) pending.current = null
        })
    },
    [seekTo],
  )

  const forwardFrom = (position: number) =>
    skipForward({
      tracks,
      position,
      duration,
      queueHasMore: queue.currentIndex >= 0 && queue.currentIndex + 1 < queue.tracks.length,
    })

  const backFrom = (position: number) =>
    skipBack({ tracks, position, duration, queueHasMore: queue.currentIndex > 0 })

  const run = (target: SkipTarget, throughQueue: () => void) =>
    SkipTarget.$match(target, {
      Seek: ({ seconds }) => jumpTo(seconds),
      Queue: () => {
        pending.current = null
        throughQueue()
      },
      None: () => {},
    })

  return {
    jumpTo,
    canGoNext: !SkipTarget.$is('None')(forwardFrom(currentTime)),
    canGoBack: !SkipTarget.$is('None')(backFrom(currentTime)),
    goNext: () => run(forwardFrom(pending.current?.seconds ?? currentTime), skipNext),
    goBack: () => run(backFrom(pending.current?.seconds ?? currentTime), skipPrevious),
  }
}
