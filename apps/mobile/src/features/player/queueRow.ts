import type { QueueTrackType } from '@gbfm/player'

import { creatorNames } from '@/music/mixSummary'
import { parseMixTitle } from '@/music/mixTitle'
import { artistSummary } from '@/music/tracklist'

export type QueueListProps = {
  readonly tracks: ReadonlyArray<QueueTrackType>
  readonly onPlay: (index: number) => void
  readonly onRemove: (index: number) => void
  readonly onMove: (from: number, to: number) => void
}

export const queueRow = (track: QueueTrackType) => ({
  title: parseMixTitle(track.title).title,
  detail:
    artistSummary(track.tracklist ?? []) ?? creatorNames({ creators: track.creators }) ?? undefined,
})
