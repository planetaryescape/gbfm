import { spotifyEntityFromUrl } from '@gbfm/spotify/entity'

import { appleMusicEntityFromUrl } from '../../apple-music/entity'
import type { CanvasPlaylistTrack, CanvasTrack } from './contracts'

const deezerTrackId = (url: string): string | null => {
  const parsed = URL.parse(url)

  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    (parsed.hostname !== 'www.deezer.com' && parsed.hostname !== 'deezer.com') ||
    parsed.username ||
    parsed.password ||
    parsed.port ||
    parsed.hash
  )
    return null

  const match = /^\/track\/(\d+)\/?$/.exec(parsed.pathname)

  return match?.[1] ?? null
}

const providerRecordingIds = (track: CanvasTrack): ReadonlyArray<string> => {
  const keys: Array<string> = []
  const spotify = spotifyEntityFromUrl(track.links.spotify)

  if (spotify?.kind === 'track') keys.push(`spotify:track:${spotify.id}`)

  if (track.links.apple) {
    const apple = appleMusicEntityFromUrl(track.links.apple)

    if (apple?.kind === 'song') keys.push(`apple:song:${apple.id}`)
  }

  if (track.links.deezer) {
    const deezer = deezerTrackId(track.links.deezer)

    if (deezer) keys.push(`deezer:track:${deezer}`)
  }

  return keys
}

const canonicalEntityKey = (track: CanvasTrack): string | null => {
  const entityId = track.entityId?.trim()

  return entityId ? `gbfm:track:${entityId.toLowerCase()}` : null
}

export const canvasRecordingAliases = (track: CanvasTrack): ReadonlyArray<string> => {
  const canonical = canonicalEntityKey(track)
  const entityId = track.entityId?.trim().toLowerCase()

  const aliases = [
    ...(canonical ? [canonical] : []),
    ...(entityId ? [entityId] : []),
    ...providerRecordingIds(track),
    track.id,
  ]

  return [...new Set(aliases)]
}

export const canvasRecordingId = (track: CanvasTrack): string | null =>
  canonicalEntityKey(track) ?? providerRecordingIds(track)[0] ?? null

export const canvasPlaylistTrack = (track: CanvasTrack): CanvasPlaylistTrack | null => {
  const recordingId = canvasRecordingId(track)

  if (!recordingId) return null

  return {
    id: track.id,
    recordingId,
    aliases: [...canvasRecordingAliases(track)],
    title: track.title,
    artist: track.artist,
    spotify: track.links.spotify,
    ...(track.links.apple === undefined ? null : { apple: track.links.apple }),
  }
}

export const normalizeRecordingSelection = (
  tokens: ReadonlyArray<string>,
  tracks: ReadonlyArray<CanvasPlaylistTrack>,
): ReadonlyArray<string> => {
  if (tracks.length === 0) return [...new Set(tokens)]

  const aliases = new Map<string, string>()

  for (const track of tracks) {
    aliases.set(track.recordingId, track.recordingId)

    for (const alias of track.aliases) {
      if (aliases.has(alias)) continue

      aliases.set(alias, track.recordingId)
    }
  }

  const selected: Array<string> = []
  const seen = new Set<string>()

  for (const token of tokens) {
    const recordingId = aliases.get(token.trim())

    if (!recordingId || seen.has(recordingId)) continue

    seen.add(recordingId)
    selected.push(recordingId)
  }

  return selected
}
