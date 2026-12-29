import { spotifyEntityFromUrl } from '@gbfm/spotify/entity'

import { appleMusicEntityFromUrl } from '../../apple-music/entity'
import type { CanvasPlaylistTrack } from './contracts'

export const chosenTracks = (
  recordingIds: ReadonlyArray<string>,
  tracks: ReadonlyArray<CanvasPlaylistTrack>,
): ReadonlyArray<CanvasPlaylistTrack> => {
  const byRecordingId = new Map(tracks.map((track) => [track.recordingId, track]))

  return recordingIds.flatMap((recordingId) => {
    const track = byRecordingId.get(recordingId)

    return track ? [track] : []
  })
}

export const spotifyTrackUri = (url: string): string | null => {
  const entity = spotifyEntityFromUrl(url)

  return entity?.kind === 'track' ? entity.uri : null
}

export const spotifyCopyText = (
  recordingIds: ReadonlyArray<string>,
  tracks: ReadonlyArray<CanvasPlaylistTrack>,
) =>
  chosenTracks(recordingIds, tracks)
    .map((track) => track.spotify)
    .join('\n')

export interface MissingSpotifyTracks {
  readonly selectedCount: number
  readonly linkedCount: number
  readonly unlinkedCount: number
  readonly missing: ReadonlyArray<{
    readonly recordingId: string
    readonly title: string
    readonly uri: string
  }>
  readonly missingUris: ReadonlyArray<string>
}

export const missingSpotifyTracks = (
  recordingIds: ReadonlyArray<string>,
  tracks: ReadonlyArray<CanvasPlaylistTrack>,
  existingUris: ReadonlyArray<string>,
): MissingSpotifyTracks => {
  const chosen = chosenTracks(recordingIds, tracks)
  const existing = new Set(existingUris)
  const queued = new Set<string>()

  const missing: Array<{
    readonly recordingId: string
    readonly title: string
    readonly uri: string
  }> = []

  let linkedCount = 0

  for (const track of chosen) {
    const uri = spotifyTrackUri(track.spotify)

    if (uri === null) continue

    linkedCount += 1

    if (existing.has(uri) || queued.has(uri)) continue

    queued.add(uri)
    missing.push({ recordingId: track.recordingId, title: track.title, uri })
  }

  return {
    selectedCount: chosen.length,
    linkedCount,
    unlinkedCount: chosen.length - linkedCount,
    missing,
    missingUris: missing.map(({ uri }) => uri),
  }
}

export const appleSongLinks = (
  recordingIds: ReadonlyArray<string>,
  tracks: ReadonlyArray<CanvasPlaylistTrack>,
): ReadonlyArray<string> => {
  const seen = new Set<string>()
  const links: Array<string> = []

  for (const track of chosenTracks(recordingIds, tracks)) {
    if (!track.apple) continue

    const entity = appleMusicEntityFromUrl(track.apple)

    if (entity?.kind !== 'song' || seen.has(entity.id)) continue

    seen.add(entity.id)
    links.push(track.apple)
  }

  return links
}

export const playlistAttemptKey = (name: string, contentId: string, playlistId: string) =>
  `${name}:${contentId}:${playlistId}`
