export interface TracklistCredit {
  readonly title: string
  readonly artist?: string
}

export interface TracklistEntryValue extends TracklistCredit {
  readonly timestamp?: number
  readonly links?: ReadonlyArray<string>
}

export const STREAMING_PLATFORMS = [
  {
    id: 'bandcamp',
    label: 'Bandcamp',
    hosts: ['bandcamp.com'],
    search: (query: string) => `https://bandcamp.com/search?item_type=t&q=${query}`,
  },
  {
    id: 'spotify',
    label: 'Spotify',
    hosts: ['open.spotify.com', 'spotify.link'],
    search: (query: string) => `https://open.spotify.com/search/${query}`,
  },
  {
    id: 'apple_music',
    label: 'Apple Music',
    hosts: ['music.apple.com'],
    search: (query: string) => `https://music.apple.com/search?term=${query}`,
  },
  {
    id: 'youtube',
    label: 'YouTube',
    hosts: ['youtube.com', 'youtu.be'],
    search: (query: string) => `https://www.youtube.com/results?search_query=${query}`,
  },
  { id: 'soundcloud', label: 'SoundCloud', hosts: ['soundcloud.com'], search: null },
  { id: 'tidal', label: 'Tidal', hosts: ['tidal.com'], search: null },
  { id: 'boomkat', label: 'Boomkat', hosts: ['boomkat.com'], search: null },
] as const

export const streamingPlatform = (url: string) => {
  const host = /^https:\/\/([^/?#@:]+)(?:[/?#]|$)/i.exec(url)?.[1]?.toLowerCase()

  if (!host) return null

  return (
    STREAMING_PLATFORMS.find((platform) =>
      platform.hosts.some((known) => host === known || host.endsWith(`.${known}`)),
    ) ?? null
  )
}

const URL_IN_LINE = /https:\/\/[^\s<>()[\]]+/gi

const extractStreamingLinks = (raw: string) => {
  const links: Array<string> = []

  const text = raw.replace(URL_IN_LINE, (match) => {
    const url = match.replace(/[.,;]+$/, '')

    if (!streamingPlatform(url)) return match

    if (!links.includes(url)) links.push(url)

    return ''
  })

  if (links.length === 0) return { text: raw, links }

  return {
    text: text
      .replace(/ {2,}/g, ' ')
      .trim()
      .replace(/\s+[-–—|]$/, ''),
    links,
  }
}

export const trackStreamingLinks = (entry: TracklistEntryValue) => {
  const { title, artist } = tracklistDisplayParts(entry)
  const query = encodeURIComponent([artist, title].filter(Boolean).join(' '))

  const exact = (entry.links ?? []).flatMap((href) => {
    const platform = streamingPlatform(href)

    return platform ? [{ label: platform.label, href, exact: true }] : []
  })

  const searches = STREAMING_PLATFORMS.flatMap((platform) =>
    platform.search && !exact.some((link) => link.label === platform.label)
      ? [{ label: platform.label, href: platform.search(query), exact: false }]
      : [],
  )

  return [...exact, ...searches]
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
  const { text, links } = extractStreamingLinks(raw)
  const entry = parseTracklistLine(text)

  return links.length > 0 ? { ...entry, links } : entry
}

const parseTracklistLine = (raw: string): TracklistEntryValue => {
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
