import type { TracklistEntryValue } from '@gbfm/rich-content/tracklist'

export type TimedTrack = {
  readonly entry: TracklistEntryValue
  readonly startsAt: number | null
  readonly seconds: number | null
}

const SHORTEST_ROW = 44

const LONGEST_ROW = 120

const POINTS_PER_MINUTE = 14

const validStart = (timestamp: number | undefined, duration: number): number | null =>
  timestamp !== undefined &&
  Number.isFinite(timestamp) &&
  timestamp >= 0 &&
  (duration <= 0 || timestamp < duration)
    ? timestamp
    : null

export const timedTracks = (
  entries: ReadonlyArray<TracklistEntryValue>,
  duration = 0,
): ReadonlyArray<TimedTrack> => {
  const starts = entries.map((entry) => validStart(entry.timestamp, duration))

  return entries.map((entry, index) => {
    const startsAt = starts[index] ?? null

    if (startsAt === null) return { entry, startsAt, seconds: null }

    const next = starts.slice(index + 1).find((start) => start !== null && start > startsAt)
    const end = next ?? (duration > 0 ? duration : null)

    return { entry, startsAt, seconds: end === null ? null : end - startsAt }
  })
}

export const trackRowHeight = (seconds: number | null): number =>
  seconds === null
    ? SHORTEST_ROW
    : Math.round(Math.min(LONGEST_ROW, Math.max(SHORTEST_ROW, (seconds / 60) * POINTS_PER_MINUTE)))
