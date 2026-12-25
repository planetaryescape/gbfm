export interface TracklistCredit {
  readonly title: string
  readonly artist?: string
}

export interface TracklistEntryValue extends TracklistCredit {
  readonly timestamp?: number
}

const MAX_TRACKLIST_TIMESTAMP_SECONDS = 86_400

const HMS_PREFIX = /^\[?(\d{1,2}):([0-5]\d):([0-5]\d)\]?(?:\s*[-–—|]\s*|\s+)(.+)$/

const MS_PREFIX = /^\[?(\d{1,3}):([0-5]\d)\]?(?:\s*[-–—|]\s*|\s+)(.+)$/

const TAB_CREDIT = /^([^\t]+?)\t+(.+)$/

const DASH_CREDIT = /^(.+?)\s+[-–—]\s+(.+)$/

/** Splits `<Artist>\t<Title>` (Rekordbox) or `<Artist> - <Title>` into distinct artist and title fields. */
export const splitTracklistCredit = (raw: string): TracklistCredit => {
  const trimmed = raw.trim()
  const tabbed = TAB_CREDIT.exec(trimmed)

  if (tabbed) {
    const artist = (tabbed[1] ?? '').trim()
    const title = (tabbed[2] ?? '').trim()

    if (artist.length > 0 && title.length > 0) return { artist, title }
  }

  const dashed = DASH_CREDIT.exec(trimmed)

  if (dashed) {
    const artist = (dashed[1] ?? '').trim()
    const title = (dashed[2] ?? '').trim()

    if (artist.length > 0 && title.length > 0) return { artist, title }
  }

  return { title: trimmed }
}

/** Resolves displayable title and optional artist, supporting both split entries and older combined strings. */
export const tracklistDisplayParts = (entry: TracklistCredit): TracklistCredit => {
  const artist = entry.artist?.trim()

  if (artist && artist.length > 0) return { artist, title: entry.title.trim() }

  return splitTracklistCredit(entry.title)
}

/** Parses an optional leading timestamp (`MM:SS`, `H:MM:SS`, optional brackets) and artist/title split from a tracklist line. */
export const parseTracklistEntry = (raw: string): TracklistEntryValue => {
  const trimmed = raw.trim()

  const hms = HMS_PREFIX.exec(trimmed)

  if (hms) {
    const hours = Number(hms[1])
    const minutes = Number(hms[2])
    const seconds = Number(hms[3])
    const remainder = (hms[4] ?? '').trim()
    const total = hours * 3600 + minutes * 60 + seconds

    if (remainder.length > 0 && total >= 0 && total <= MAX_TRACKLIST_TIMESTAMP_SECONDS)
      return { ...splitTracklistCredit(remainder), timestamp: total }
  }

  const ms = MS_PREFIX.exec(trimmed)

  if (ms) {
    const minutes = Number(ms[1])
    const seconds = Number(ms[2])
    const remainder = (ms[3] ?? '').trim()
    const total = minutes * 60 + seconds

    if (remainder.length > 0 && total >= 0 && total <= MAX_TRACKLIST_TIMESTAMP_SECONDS)
      return { ...splitTracklistCredit(remainder), timestamp: total }
  }

  return splitTracklistCredit(trimmed)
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
