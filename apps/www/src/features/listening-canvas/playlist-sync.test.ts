import { describe, expect, it } from 'vitest'

import type { CanvasPlaylistTrack } from './contracts'
import {
  appleSongLinks,
  chosenTracks,
  missingSpotifyTracks,
  spotifyCopyText,
  spotifyTrackUri,
} from './playlist-sync'

const firstUri = 'spotify:track:1111111111111111111111'

const secondUri = 'spotify:track:2222222222222222222222'

const tracks: ReadonlyArray<CanvasPlaylistTrack> = [
  {
    id: '01',
    title: 'First',
    artist: 'Artist A',
    spotify: 'https://open.spotify.com/track/1111111111111111111111',
    apple: 'https://music.apple.com/za/album/first/123?i=456',
  },
  {
    id: '03',
    title: 'Second',
    artist: 'Artist B',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
    apple: 'https://music.apple.com/za/album/second/789',
  },
  {
    id: '06',
    title: 'Third',
    artist: 'Artist C',
    spotify: 'https://open.spotify.com/playlist/not-a-track',
    apple: 'https://music.apple.com/za/song/third/321',
  },
  {
    id: '07',
    title: 'Fourth',
    artist: 'Artist D',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
    apple: 'https://music.apple.com/za/song/duplicate/321',
  },
]

describe('canvas playlist sync selection', () => {
  it('keeps the local selection order and ignores unknown ids', () => {
    expect(chosenTracks(['06', 'missing', '01'], tracks).map((track) => track.id)).toEqual([
      '06',
      '01',
    ])
    expect(spotifyCopyText(['03', '01'], tracks)).toBe(
      [
        'https://open.spotify.com/track/2222222222222222222222',
        'https://open.spotify.com/track/1111111111111111111111',
      ].join('\n'),
    )
  })

  it('extracts only Spotify track URIs', () => {
    expect(spotifyTrackUri(tracks[0]?.spotify ?? '')).toBe(firstUri)
    expect(spotifyTrackUri(tracks[2]?.spotify ?? '')).toBeNull()
    expect(spotifyTrackUri('https://example.com/track/111')).toBeNull()
  })

  it('returns only missing Spotify tracks in local order without duplicates or unlinked tracks', () => {
    const coverage = missingSpotifyTracks(['06', '03', '01', '07'], tracks, [firstUri])

    expect(coverage).toEqual({
      selectedCount: 4,
      linkedCount: 3,
      unlinkedCount: 1,
      missing: [{ id: '03', title: 'Second', uri: secondUri }],
      missingUris: [secondUri],
    })
    expect(missingSpotifyTracks(['01'], tracks, [firstUri]).missingUris).toEqual([])
  })

  it('exports only exact Apple song links in order and deduplicates by song id', () => {
    expect(appleSongLinks(['01', '03', '06', '07'], tracks)).toEqual([
      'https://music.apple.com/za/album/first/123?i=456',
      'https://music.apple.com/za/song/third/321',
    ])
  })
})
