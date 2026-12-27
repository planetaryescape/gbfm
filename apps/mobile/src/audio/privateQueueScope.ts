import type { AudioPlaybackController } from '@gbfm/player'
import { Effect } from 'effect'

import { privatePreviewScopeChanged, type PrivatePreviewOwner } from './privatePreviewAccess'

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
