import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { CanvasPresentation, type CanvasPlaylistSnapshot } from '../contracts'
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
      trackId: '75c2aa7d-2d29-450e-8fd5-d441498c6147',
      position: 1,
      title: 'EAST',
      artistNames: ['Earl Sweatshirt'],
      coverImageUrl: 'https://cdn.example/cover.jpg',
      links: [
        {
          platform: 'apple_music',
          url: 'https://music.apple.com/us/album/east/123?i=456',
        },
        { platform: 'spotify', url: 'https://open.spotify.com/track/1Q7iiCL2o5MyLI0wxEpryG' },
      ],
    },
  ],
}

const presentation: CanvasPresentation = {
  tracks: {
    '511cc5b2-367d-470c-80a0-839aba19446c': {
      share: { drums: 12.5, bass: 30, vocals: 40, other: 17.5 },
      rgb: [154, 128, 109],
      loop: [1, 9],
      rhythm: {
        status: 'candidate',
        bpm: 90,
        beatsPerBar: 4,
        beats: [0.2, 0.867],
        downbeats: [0.2],
      },
    },
  },
}

describe('canonical Boneless canvas', () => {
  it('accepts old metadata and rejects invalid preferred loop bounds', () => {
    const meta = { share: { drums: 25, bass: 25, vocals: 25, other: 25 }, rgb: [90, 90, 90] }
    const parse = Schema.decodeUnknownOption(CanvasPresentation)
    expect(Option.isSome(parse({ tracks: { sample: meta } }))).toBe(true)
    expect(Option.isSome(parse({ tracks: { sample: { ...meta, loop: [1, 9] } } }))).toBe(true)

    for (const loop of [
      [-1, 9],
      [9, 1],
      [1, 1],
      [1, Number.POSITIVE_INFINITY],
    ]) {
      expect(Option.isNone(parse({ tracks: { sample: { ...meta, loop } } }))).toBe(true)
    }
  })

  it('maps the playlist snapshot in order with preserved notes', () => {
    const canvas = canonicalCanvas(boneless, snapshot)

    expect(canvas.tracks).toHaveLength(2)
    expect(canvas.tracks[0]).toMatchObject({
      id: '511cc5b2-367d-470c-80a0-839aba19446c',
      entityId: '511cc5b2-367d-470c-80a0-839aba19446c',
      source: 'preview',
      title: 'Loosie',
      artist: 'Earl Sweatshirt',
      notes: [],
      links: { spotify: 'https://open.spotify.com/track/77Zm1VR4gVmpUL9n7QOcmD' },
    })
    expect(canvas.tracks[1]).toMatchObject({
      title: 'EAST',
      artist: 'Earl Sweatshirt',
      notes: ['this curation would be incomplete without EAST 💀'],
      links: {
        spotify: 'https://open.spotify.com/track/1Q7iiCL2o5MyLI0wxEpryG',
        apple: 'https://music.apple.com/us/album/east/123?i=456',
      },
    })
    expect(canvas.tracks.map((track) => track.id)).toEqual(
      snapshot.tracks.map((track) => track.trackId),
    )
  })

  it('shows the article introduction and puts article notes before later ones', () => {
    const canvas = canonicalCanvas(boneless, snapshot, undefined, {
      intro: ['From the article'],
      notes: new Map([['75c2aa7d-2d29-450e-8fd5-d441498c6147', ['Article note']]]),
      annotated: new Set(),
      related: new Map(),
    })

    expect(canvas.intro).toEqual(['From the article'])
    expect(canvas.tracks[1]?.notes).toEqual([
      'Article note',
      'this curation would be incomplete without EAST 💀',
    ])
  })

  it('uses private presentation metadata for stem playback and colors', () => {
    const canvas = canonicalCanvas(boneless, snapshot, presentation)

    expect(canvas.tracks[0]).toMatchObject({
      source: 'stems',
      share: { drums: 12.5, bass: 30, vocals: 40, other: 17.5 },
      rgb: [154, 128, 109],
      rhythm: { status: 'candidate', bpm: 90, beatsPerBar: 4 },
      loop: [1, 9],
    })
    expect(canvas.tracks[1]).toMatchObject({ source: 'preview' })
  })

  it('keeps the guide copy and distinguishes stem measurements from musical claims', () => {
    const canvas = canonicalCanvas(boneless, snapshot)

    expect(canvas.lead).toEqual(boneless.lead)
    expect(canvas.origin).toEqual(boneless.origin)
    expect(canvas.sections.map((section) => section.title)).toEqual(['Not analysed', 'Notes'])
    expect(JSON.stringify(canvas.sections)).toContain('love letter to Griselda')
    expect(JSON.stringify(canvas.sections)).toContain('Boneless on Spotify')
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
      notes: [],
      links: { spotify: '' },
    })
    expect(canvas.tracks[2]?.area).toBe('unmeasured')
    expect(canvas.tracks[2]?.observation).toBe('')
  })
})
