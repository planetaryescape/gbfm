import { describe, expect, it } from 'vitest'

import { tracks as bonelessTracks } from './boneless/tracks'
import type { CanvasTrack } from './contracts'
import {
  canvasPlaylistTrack,
  canvasRecordingAliases,
  canvasRecordingId,
  normalizeRecordingSelection,
} from './track-identity'

const spotifyLink = 'https://open.spotify.com/track/1111111111111111111111'

const appleLink = 'https://music.apple.com/za/album/first/123?i=456'

const deezerLink = 'https://www.deezer.com/track/3104097'

const baseTrack = (overrides: Partial<CanvasTrack> = {}): CanvasTrack => ({
  id: 'demo-position-01',
  title: 'Display title is not identity',
  artist: 'Artist',
  prompt: '',
  x: 0,
  y: 0,
  rgb: [0, 0, 0],
  share: { drums: 0, bass: 0, vocals: 0, other: 0 },
  links: { spotify: spotifyLink, apple: appleLink, deezer: deezerLink },
  ...overrides,
})

describe('canvas recording identity', () => {
  it('prefers the canonical catalogue entity id when supplied', () => {
    const entityId = 'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA'
    const track = baseTrack({ entityId })

    expect(canvasRecordingId(track)).toBe('gbfm:track:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    expect(canvasRecordingAliases(track)).toContain(
      'gbfm:track:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    )
    expect(canvasRecordingAliases(track)).toContain('spotify:track:1111111111111111111111')
    expect(canvasRecordingAliases(track)).toContain('apple:song:456')
    expect(canvasRecordingAliases(track)).toContain('deezer:track:3104097')
  })

  it('falls back to stable provider recording ids and never to the demo position or title', () => {
    const track = baseTrack()

    expect(canvasRecordingId(track)).toBe('spotify:track:1111111111111111111111')
    expect(canvasRecordingAliases(track)).toContain('demo-position-01')
    expect(canvasRecordingAliases(track)).not.toContain(track.title)
    expect(
      canvasRecordingId(baseTrack({ links: { spotify: 'https://example.com/untracked' } })),
    ).toBeNull()
  })

  it('maps legacy position and provider tokens to the current canonical recording id', () => {
    const tracks = [
      baseTrack({ id: '01', entityId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }),
      baseTrack({
        id: '03',
        entityId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        links: { spotify: 'https://open.spotify.com/track/2222222222222222222222' },
      }),
    ].flatMap((track) => {
      const summary = canvasPlaylistTrack(track)

      return summary ? [summary] : []
    })

    expect(tracks).toHaveLength(2)
    expect(
      normalizeRecordingSelection(['03', '01', 'spotify:track:2222222222222222222222'], tracks),
    ).toEqual([
      'gbfm:track:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      'gbfm:track:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    ])
  })

  it('gives every current demo map track a stable provider recording id', () => {
    const summaries = bonelessTracks.flatMap((track) => {
      const summary = canvasPlaylistTrack(track)

      return summary ? [summary] : []
    })

    expect(summaries).toHaveLength(bonelessTracks.length)
    expect(summaries.every((track) => track.recordingId.startsWith('spotify:track:'))).toBe(true)
    expect(summaries.every((track, index) => track.recordingId !== bonelessTracks[index]?.id)).toBe(
      true,
    )
  })
})
