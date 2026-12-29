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

const firstId = 'gbfm:track:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

const tracks: ReadonlyArray<CanvasPlaylistTrack> = [
  {
    id: '01',
    recordingId: firstId,
    aliases: [firstId, firstUri, '01'],
    title: 'First',
    artist: 'Artist A',
    spotify: 'https://open.spotify.com/track/1111111111111111111111',
    apple: 'https://music.apple.com/za/album/first/123?i=456',
  },
  {
    id: '03',
    recordingId: secondUri,
    aliases: [secondUri, '03'],
    title: 'Second',
    artist: 'Artist B',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
    apple: 'https://music.apple.com/za/album/second/789',
  },
  {
    id: '06',
    recordingId: 'spotify:playlist:not-a-track',
    aliases: ['spotify:playlist:not-a-track', '06'],
    title: 'Third',
    artist: 'Artist C',
    spotify: 'https://open.spotify.com/playlist/not-a-track',
    apple: 'https://music.apple.com/za/song/third/321',
  },
  {
    id: '07',
    recordingId: 'spotify:track:4444444444444444444444',
    aliases: ['spotify:track:4444444444444444444444', '07'],
    title: 'Fourth',
    artist: 'Artist D',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
    apple: 'https://music.apple.com/za/song/duplicate/321',
  },
]

describe('canvas playlist sync selection', () => {
  it('keeps the local recording order and ignores unknown ids', () => {
    expect(
      chosenTracks(['spotify:playlist:not-a-track', 'missing', firstId], tracks).map(
        (track) => track.recordingId,
      ),
    ).toEqual(['spotify:playlist:not-a-track', firstId])
    expect(spotifyCopyText([secondUri, firstId], tracks)).toBe(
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
    const coverage = missingSpotifyTracks(
      ['spotify:playlist:not-a-track', secondUri, firstId, 'spotify:track:4444444444444444444444'],
      tracks,
      [firstUri],
    )

    expect(coverage).toEqual({
      selectedCount: 4,
      linkedCount: 3,
      unlinkedCount: 1,
      missing: [{ recordingId: secondUri, title: 'Second', uri: secondUri }],
      missingUris: [secondUri],
    })
    expect(missingSpotifyTracks([firstId], tracks, [firstUri]).missingUris).toEqual([])
  })

  it('exports only exact Apple song links in order and deduplicates by song id', () => {
    expect(
      appleSongLinks(
        [
          firstId,
          secondUri,
          'spotify:playlist:not-a-track',
          'spotify:track:4444444444444444444444',
        ],
        tracks,
      ),
    ).toEqual([
      'https://music.apple.com/za/album/first/123?i=456',
      'https://music.apple.com/za/song/third/321',
    ])
  })
})
