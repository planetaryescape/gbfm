import type { AudioPlaybackController } from '@gbfm/player'
import { Effect } from 'effect'

import { privatePreviewScopeChanged, type PrivatePreviewOwner } from './privatePreviewAccess'

export const removeFailedPrivateTrack = Effect.fn('NowPlaying.removeFailedPrivateTrack')(function* (
  playback: Pick<AudioPlaybackController, 'getSnapshot' | 'pause' | 'removeFromQueue'>,
  url: string,
  isCurrent: () => boolean,
) {
  if (!isCurrent()) return
  const failed = playback.getSnapshot().queue.current

  if (!failed || failed.url !== url) return
  yield* playback.pause

  if (!isCurrent()) return
  const queue = playback.getSnapshot().queue

  if (queue.current?.id !== failed.id || queue.current.url !== url) return
  yield* playback.removeFromQueue(queue.currentIndex)
})

export const removeStalePrivateTracks = Effect.fn('NowPlaying.removePrivateTracks')(function* (
  playback: Pick<AudioPlaybackController, 'getSnapshot' | 'pause' | 'removeFromQueue'>,
  owners: ReadonlyMap<string, PrivatePreviewOwner>,
  identity: string | null,
  token: string | null,
  isCurrent: () => boolean,
) {
  while (isCurrent()) {
    const queue = playback.getSnapshot().queue

    const stale = (id: string) => {
      const owner = owners.get(id)

      return owner !== undefined && privatePreviewScopeChanged(owner, identity, token)
    }

    let index = queue.tracks.findIndex(
      (item, index) => index !== queue.currentIndex && stale(item.id),
    )

    if (index < 0) index = queue.tracks.findIndex((item) => stale(item.id))

    if (index < 0) return

    if (index === queue.currentIndex) yield* playback.pause

    if (!isCurrent()) return
    yield* playback.removeFromQueue(index)
  }
})
