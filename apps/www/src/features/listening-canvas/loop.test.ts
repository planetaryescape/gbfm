import { describe, expect, test } from 'vitest'

import { nearestBeat, playhead, adjustLoop, snapLoopToGrid, snapToHit } from './loop'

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

describe('canvas loop adjusting', () => {
  test('moves one edge and keeps the other', () => {
    expect(adjustLoop([5, 8], 'start', 6, 30, 0.5)).toEqual([6, 8])
    expect(adjustLoop([5, 8], 'end', 12, 30, 0.5)).toEqual([5, 12])
  })

  test('stops an edge before it crosses the other or leaves the clip', () => {
    expect(adjustLoop([5, 8], 'start', 9, 30, 0.5)).toEqual([7.5, 8])
    expect(adjustLoop([5, 8], 'end', 2, 30, 0.5)).toEqual([5, 5.5])
    expect(adjustLoop([5, 8], 'start', -2, 30, 0.5)).toEqual([0, 8])
    expect(adjustLoop([5, 8], 'end', 40, 30, 0.5)).toEqual([5, 30])
  })

  test('slides the whole loop without changing its length', () => {
    expect(adjustLoop([5, 8], 'move', 10, 30, 0.5)).toEqual([10, 13])
    expect(adjustLoop([5, 8], 'move', 29, 30, 0.5)).toEqual([27, 30])
    expect(adjustLoop([5, 8], 'move', -1, 30, 0.5)).toEqual([0, 3])
  })

  test('finds a beat only within reach', () => {
    expect(nearestBeat(2.1, 10, [1, 2, 3])).toBe(2)
    expect(nearestBeat(2.5, 10, [1, 2, 3])).toBeUndefined()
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
