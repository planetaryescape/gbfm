import { activeTracklistIndex } from '@gbfm/rich-content/tracklist'
import { Data } from 'effect'

import { canSeekTrackTimestamp } from './tracklistSeek'

type Timed = { readonly timestamp?: number }

export type SkipTarget =
  | { readonly _tag: 'Seek'; readonly seconds: number }
  | { readonly _tag: 'Queue' }
  | { readonly _tag: 'None' }

export const SkipTarget = Data.taggedEnum<SkipTarget>()

type SkipInput = {
  readonly tracks: ReadonlyArray<Timed>
  readonly position: number
  readonly duration: number
  readonly queueHasMore: boolean
}

const SEEK_TOLERANCE_SECONDS = 0.5

const isTimed = (tracks: ReadonlyArray<Timed>) =>
  tracks.some((track) => track.timestamp !== undefined)

export const currentTrackIndex = (tracks: ReadonlyArray<Timed>, position: number): number | null =>
  activeTracklistIndex(tracks, position + SEEK_TOLERANCE_SECONDS)

const nextTrackStart = (tracks: ReadonlyArray<Timed>, position: number): number | null => {
  const later = tracks.flatMap(({ timestamp }) =>
    timestamp !== undefined && timestamp > position + SEEK_TOLERANCE_SECONDS ? [timestamp] : [],
  )

  return later.length > 0 ? Math.min(...later) : null
}

export const nextTrackIndex = (tracks: ReadonlyArray<Timed>, position: number): number | null => {
  const start = nextTrackStart(tracks, position)

  return start === null ? null : tracks.findIndex((track) => track.timestamp === start)
}

const throughQueue = (queueHasMore: boolean) =>
  queueHasMore ? SkipTarget.Queue() : SkipTarget.None()

export const skipForward = ({
  tracks,
  position,
  duration,
  queueHasMore,
}: SkipInput): SkipTarget => {
  const start = nextTrackStart(tracks, position)

  if (start === null) return throughQueue(queueHasMore)

  if (duration <= 0) return SkipTarget.None()

  return canSeekTrackTimestamp(start, duration)
    ? SkipTarget.Seek({ seconds: start })
    : throughQueue(queueHasMore)
}

export const skipBack = ({ tracks, position, duration, queueHasMore }: SkipInput): SkipTarget => {
  if (!isTimed(tracks)) return throughQueue(queueHasMore)

  if (duration <= 0) return SkipTarget.None()

  const index = currentTrackIndex(tracks, position)
  const start = (index === null ? undefined : tracks[index]?.timestamp) ?? 0

  const earlier = tracks.flatMap(({ timestamp }) =>
    timestamp !== undefined && timestamp < start ? [timestamp] : [],
  )

  if (earlier.length > 0) return SkipTarget.Seek({ seconds: Math.max(...earlier) })

  return queueHasMore ? SkipTarget.Queue() : SkipTarget.Seek({ seconds: start })
}
