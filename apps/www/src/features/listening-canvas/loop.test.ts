import { describe, expect, test } from 'vitest'

import { playhead, snapLoopToGrid, snapToHit } from './loop'

describe('canvas loop position', () => {
  test('clamps a stopped transport to the recording bounds', () => {
    expect(playhead(-0.03, 30, false, null)).toBe(0)
    expect(playhead(12, 30, false, null)).toBe(12)
    expect(playhead(35, 30, false, null)).toBe(30)
  })

  test('wraps the whole recording at the loop boundary', () => {
    expect(playhead(30, 30, true, null)).toBe(0)
    expect(playhead(65, 30, true, null)).toBe(5)
  })

  test('wraps a selected section while preserving the lead-in', () => {
    expect(playhead(1, 30, true, [5, 8])).toBe(1)
    expect(playhead(8, 30, true, [5, 8])).toBe(5)
    expect(playhead(12, 30, true, [5, 8])).toBe(6)
    expect(playhead(12, 30, false, [5, 8])).toBe(12)
  })
})

describe('canvas loop edges', () => {
  test('snaps both ends to the same beat grid only when both are close', () => {
    expect(snapLoopToGrid(1.04, 3.96, 10, [1, 2, 3, 4])).toEqual([1, 4])
    expect(snapLoopToGrid(3.96, 1.04, 10, [1, 2, 3, 4])).toEqual([1, 4])
    expect(snapLoopToGrid(1.04, 3.7, 10, [1, 2, 3, 4])).toBeNull()
    expect(snapLoopToGrid(1.04, 1.1, 10, [1, 2, 3, 4])).toBeNull()
    expect(snapLoopToGrid(1.04, 3.96, 10, [])).toBeNull()
  })

  test('clamps edges when no waveform is available', () => {
    expect(snapToHit(-1, 30, [], 1000)).toBe(0)
    expect(snapToHit(31, 30, [], 1000)).toBe(30)
    expect(snapToHit(4.2, 30, [], 1000)).toBe(4.2)
  })

  test('preserves a selected edge in silence', () => {
    expect(snapToHit(1, 3, [new Float32Array(3000)], 1000)).toBe(1)
  })

  test('snaps to an isolated energy rise near the selected edge', () => {
    const channel = new Float32Array(3000)
    channel.fill(1, 1050, 1100)

    expect(snapToHit(1, 3, [channel], 1000)).toBeCloseTo(1.05, 3)
    expect(snapToHit(0.01, 3, [channel], 1000)).toBe(0.01)
    expect(snapToHit(2.99, 3, [channel], 1000)).toBe(2.99)
  })
})
