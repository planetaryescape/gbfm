export interface TracklistEntryValue {
  readonly title: string
  readonly timestamp?: number
}

const MAX_TRACKLIST_TIMESTAMP_SECONDS = 86_400

const HMS_PREFIX = /^\[?(\d{1,2}):([0-5]\d):([0-5]\d)\]?(?:\s*[-–—|]\s*|\s+)(.+)$/

const MS_PREFIX = /^\[?(\d{1,3}):([0-5]\d)\]?(?:\s*[-–—|]\s*|\s+)(.+)$/

/** Parses an optional leading timestamp (`MM:SS`, `H:MM:SS`, optional brackets) from a tracklist line. */
export const parseTracklistEntry = (raw: string): TracklistEntryValue => {
  const trimmed = raw.trim()

  const hms = HMS_PREFIX.exec(trimmed)

  if (hms) {
    const hours = Number(hms[1])
    const minutes = Number(hms[2])
    const seconds = Number(hms[3])
    const title = (hms[4] ?? '').trim()
    const total = hours * 3600 + minutes * 60 + seconds

    if (title.length > 0 && total >= 0 && total <= MAX_TRACKLIST_TIMESTAMP_SECONDS)
      return { title, timestamp: total }
  }

  const ms = MS_PREFIX.exec(trimmed)

  if (ms) {
    const minutes = Number(ms[1])
    const seconds = Number(ms[2])
    const title = (ms[3] ?? '').trim()
    const total = minutes * 60 + seconds

    if (title.length > 0 && total >= 0 && total <= MAX_TRACKLIST_TIMESTAMP_SECONDS)
      return { title, timestamp: total }
  }

  return { title: trimmed }
}

/** Formats non-negative seconds as `MM:SS` or `H:MM:SS`. */
export const formatTracklistTimestamp = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00'

  const total = Math.floor(seconds)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const secs = total % 60

  if (hours > 0)
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`

  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`
}

/** Returns the index of the active timestamped track for a playback position, or null if none applies. */
export const activeTracklistIndex = (
  tracks: ReadonlyArray<{ readonly timestamp?: number }>,
  currentTime: number,
): number | null => {
  if (!Number.isFinite(currentTime) || currentTime < 0) return null

  let bestIndex: number | null = null
  let bestTimestamp = -1

  for (let index = 0; index < tracks.length; index++) {
    const timestamp = tracks[index]?.timestamp

    if (
      timestamp !== undefined &&
      Number.isFinite(timestamp) &&
      timestamp >= 0 &&
      timestamp <= currentTime &&
      timestamp >= bestTimestamp
    ) {
      bestTimestamp = timestamp
      bestIndex = index
    }
  }

  return bestIndex
}
