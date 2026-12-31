import { describe, expect, it } from 'vitest'

import type { CanvasTrack } from '../contracts'
import { arrangeLandscape, drumEnergyX } from './landscape'

const track = (id: string, drums: number): CanvasTrack => ({
  id,
  title: id,
  artist: 'Test artist',
  source: 'stems',
  prompt: '',
  x: 0,
  y: 0,
  rgb: [90, 90, 90],
  share: { drums, bass: 40, vocals: 40, other: 20 - drums },
  links: { spotify: '' },
})

const overlapping = (tracks: ReadonlyArray<CanvasTrack>) =>
  tracks.some((left, index) =>
    tracks
      .slice(index + 1)
      .some((right) => Math.abs(left.x - right.x) < 250 && Math.abs(left.y - right.y) < 410),
  )

describe('Boneless landscape', () => {
  it('places measured tracks by drum share without changing playlist order or notes', () => {
    const tracks = [
      track('loud', 43.4),
      { ...track('none', 0), prompt: 'Original note' },
      track('some', 2),
    ]

    const result = arrangeLandscape(tracks)

    expect(result.tracks.map((item) => item.id)).toEqual(['loud', 'none', 'some'])
    expect(result.tracks.map((item) => item.x)).toEqual([43.4, 0, 2].map(drumEnergyX))
    expect(result.tracks.every((item) => item.area === 'drum-energy')).toBe(true)
    expect(result.tracks[1]?.prompt).toBe('Original note')
    expect(result.sections.map((section) => section.title)).toEqual(['Drum energy'])
  })

  it('keeps the axis continuous and inside its bounds', () => {
    expect([0, 100, 120].map(drumEnergyX)).toEqual([1400, 7000, 7000])
    expect(drumEnergyX(10.1)).toBeGreaterThan(drumEnergyX(9.9))
  })

  it('does not describe missing analysis as zero drums', () => {
    const result = arrangeLandscape([{ ...track('preview', 0), source: 'preview' }])

    expect(result.tracks[0]).toMatchObject({ area: 'unmeasured', observation: '' })
    expect(result.tracks[0]?.x).toBeGreaterThan(drumEnergyX(100))
    expect(result.sections.map((section) => section.title)).toEqual(['Not analysed'])
  })

  it('separates a crowded low end deterministically within the camera', () => {
    const shares = [
      0, 0, 0, 0, 0, 0, 0, 0, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.2, 0.2, 0.2, 0.3, 0.3, 0.3, 0.4, 0.4,
      0.5, 0.5, 0.6, 0.7, 0.7, 0.7, 0.7, 0.8, 1, 1.2, 1.5, 1.7, 1.9, 2.4, 2.6, 2.7, 2.9, 2.9, 3.1,
      3.7, 3.8, 4.4, 5, 5.4, 5.5, 5.7, 6.4, 6.6, 7.3, 8.5, 8.6, 9.3, 9.4, 10.3, 10.5, 10.7, 11.3,
      12.8, 13.6, 14.4, 15, 19.2, 19.3, 21.2, 22, 43.4,
    ]

    const tracks = shares.map((share, index) => track(String(index), share))
    const result = arrangeLandscape(tracks)

    expect(arrangeLandscape(tracks)).toEqual(result)
    expect(overlapping(result.tracks)).toBe(false)
    expect(Math.max(...result.tracks.map((item) => item.y))).toBeLessThanOrEqual(6900)
  })

  it('tightens rows rather than leaving the camera when many shares are identical', () => {
    const result = arrangeLandscape(
      Array.from({ length: 30 }, (_, index) => track(String(index), 0)),
    )

    expect(new Set(result.tracks.map((item) => item.y)).size).toBe(30)
    expect(Math.max(...result.tracks.map((item) => item.y))).toBe(6900)
  })
})
