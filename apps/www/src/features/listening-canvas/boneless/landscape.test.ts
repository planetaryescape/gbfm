import { describe, expect, it } from 'vitest'

import type { CanvasTrack } from '../contracts'
import { arrangeLandscape } from './landscape'

const track = (id: string, share: CanvasTrack['share']): CanvasTrack => ({
  id,
  title: id,
  artist: 'Test artist',
  source: 'stems',
  prompt: '',
  x: 0,
  y: 0,
  rgb: [90, 90, 90],
  share,
  links: { spotify: '' },
})

describe('Boneless landscape', () => {
  it('groups measured balances without changing playback order or original notes', () => {
    const tracks = [
      track('voice', { drums: 1, bass: 10, vocals: 70, other: 19 }),
      track('drums', { drums: 25, bass: 20, vocals: 40, other: 15 }),
      { ...track('bass', { drums: 0, bass: 50, vocals: 40, other: 10 }), prompt: 'Original note' },
      track('other', { drums: 2, bass: 15, vocals: 40, other: 43 }),
    ]

    const result = arrangeLandscape(tracks)
    expect(result.tracks.map((item) => item.id)).toEqual(tracks.map((item) => item.id))
    expect(result.tracks.map((item) => item.area)).toEqual([
      'voice',
      'drums',
      'bass',
      'accompaniment',
    ])
    expect(result.tracks[2]?.prompt).toBe('Original note')
    expect(result.tracks[2]?.observation).toBe('Drum stem: 0.0%. Bass has the largest share.')
    expect(result.sections).toHaveLength(4)
  })

  it('does not describe missing analysis as zero drums', () => {
    const result = arrangeLandscape([
      { ...track('preview', { drums: 0, bass: 0, vocals: 0, other: 0 }), source: 'preview' },
    ])

    expect(result.tracks[0]).toMatchObject({ area: 'unmeasured', observation: '' })
    expect(result.sections[0]?.title).toBe('Not analysed')
  })

  it('keeps a large group deterministic and leaves room for artwork and notes', () => {
    const tracks = Array.from({ length: 66 }, (_, index) =>
      track(String(index), { drums: 1, bass: 40, vocals: 40, other: 19 }),
    )

    const first = arrangeLandscape(tracks)
    expect(arrangeLandscape(tracks)).toEqual(first)

    for (const [index, left] of first.tracks.entries()) {
      for (const right of first.tracks.slice(index + 1)) {
        expect(Math.abs(left.x - right.x) >= 250 || Math.abs(left.y - right.y) >= 410).toBe(true)
      }
    }
  })
})
