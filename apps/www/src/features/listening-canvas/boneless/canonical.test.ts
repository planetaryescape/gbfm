import { describe, expect, it } from 'vitest'

import type { CanvasPlaylistSnapshot } from '../contracts'
import { canonicalCanvas } from './canonical'
import { boneless } from './index'

const snapshot: CanvasPlaylistSnapshot = {
  revision: 15,
  tracks: [
    {
      trackId: '511cc5b2-367d-470c-80a0-839aba19446c',
      position: 0,
      title: 'Loosie',
      artistNames: ['Earl Sweatshirt'],
      coverImageUrl: null,
      links: [
        {
          platform: 'spotify',
          url: 'https://open.spotify.com/track/77Zm1VR4gVmpUL9n7QOcmD',
        },
      ],
    },
    {
      trackId: 'daff1491-eab6-464f-9e5f-79f55d47e298',
      position: 1,
      title: 'Nobles (feat. Earl Sweatshirt & Navy Blue)',
      artistNames: ['The Alchemist', 'Earl Sweatshirt', 'Navy Blue'],
      coverImageUrl: 'https://cdn.example/cover.jpg',
      links: [
        {
          platform: 'apple_music',
          url: 'https://music.apple.com/us/album/nobles/123?i=456',
        },
        { platform: 'spotify', url: 'https://open.spotify.com/track/6Ecv0YG6QR0Zggsdw3u3mb' },
      ],
    },
  ],
}

describe('canonical Boneless canvas', () => {
  it('maps the playlist snapshot in order with preview audio and preserved notes', () => {
    const canvas = canonicalCanvas(boneless, snapshot)

    expect(canvas.tracks).toHaveLength(2)
    expect(canvas.tracks[0]).toMatchObject({
      id: '511cc5b2-367d-470c-80a0-839aba19446c',
      entityId: '511cc5b2-367d-470c-80a0-839aba19446c',
      source: 'preview',
      title: 'Loosie',
      artist: 'Earl Sweatshirt',
      prompt: '',
      links: { spotify: 'https://open.spotify.com/track/77Zm1VR4gVmpUL9n7QOcmD' },
    })
    expect(canvas.tracks[1]).toMatchObject({
      title: 'Nobles (feat. Earl Sweatshirt & Navy Blue)',
      artist: 'The Alchemist, Earl Sweatshirt, Navy Blue',
      prompt: 'boneless and gliding over the beat. its like drumless boom bap',
      links: {
        spotify: 'https://open.spotify.com/track/6Ecv0YG6QR0Zggsdw3u3mb',
        apple: 'https://music.apple.com/us/album/nobles/123?i=456',
      },
    })
    expect(canvas.tracks[0]?.x).toBeLessThan(canvas.tracks[1]?.x ?? 0)
  })

  it('keeps the guide copy and adds the offbeat and closing sections', () => {
    const canvas = canonicalCanvas(boneless, snapshot)

    expect(canvas.lead).toEqual(boneless.lead)
    expect(canvas.origin).toEqual(boneless.origin)
    expect(canvas.sections.map((section) => section.title)).toEqual([
      'Gliding over the beat',
      'So what makes it boneless?',
    ])
    expect(JSON.stringify(canvas.sections)).toContain('love letter to Griselda')
    expect(JSON.stringify(canvas.sections)).toContain('Boneless on Spotify')
    expect(JSON.stringify(canvas.intro)).toContain('preview clip')
  })

  it('lays out additional snapshot tracks with deterministic fallback presentation', () => {
    const canvas = canonicalCanvas(boneless, {
      revision: 16,
      tracks: [
        ...snapshot.tracks,
        {
          trackId: 'unknown-track',
          position: 2,
          title: 'Unknown',
          artistNames: [],
          coverImageUrl: null,
          links: [],
        },
      ],
    })

    expect(canvas.tracks[2]).toMatchObject({
      id: 'unknown-track',
      source: 'preview',
      prompt: '',
      links: { spotify: '' },
    })
    expect(canvas.tracks[2]?.x).toBeGreaterThan(canvas.tracks[1]?.x ?? 0)
  })
})
