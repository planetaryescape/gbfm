import { describe, expect, it } from 'vitest'

import { timelineTicks } from './timeline'

describe('excerpt timeline', () => {
  it('shows seconds without inventing a beat grid for unmeasured audio', () => {
    expect(timelineTicks(12, 400)).toEqual([
      { time: 0, kind: 'second', label: '0:00' },
      { time: 5, kind: 'second', label: '0:05' },
      { time: 10, kind: 'second', label: '0:10' },
    ])
  })

  it('labels excerpt bars and preserves beat positions for supported candidates', () => {
    const ticks = timelineTicks(6, 600, {
      status: 'candidate',
      bpm: 120,
      beatsPerBar: 4,
      beats: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5],
      downbeats: [0, 2, 4],
    })

    expect(ticks.filter((tick) => tick.kind === 'bar')).toEqual([
      { time: 0, kind: 'bar', label: '1' },
      { time: 2, kind: 'bar', label: '2' },
      { time: 4, kind: 'bar', label: '3' },
    ])
    expect(ticks).toContainEqual({ time: 0.5, kind: 'beat', label: '' })
    expect(ticks.filter((tick) => tick.kind === 'beat').map((tick) => tick.time)).not.toContain(2)
  })

  it('does not assert bars for ambiguous pulse counts or unresolved meter', () => {
    const rhythm = {
      status: 'review',
      bpm: 90,
      beatsPerBar: null,
      beats: [0, 1, 2],
      downbeats: [0, 2],
      pulseOptions: [
        { bpm: 90, beatsPerBar: 2 },
        { bpm: 180, beatsPerBar: 4 },
      ],
    } satisfies Parameters<typeof timelineTicks>[2]

    expect(timelineTicks(6, 600, rhythm).filter((tick) => tick.kind === 'bar')).toEqual([])
    expect(timelineTicks(6, 600, rhythm)).toContainEqual({ time: 1, kind: 'beat', label: '' })
    expect(
      timelineTicks(6, 600, { ...rhythm, bpm: null }).some((tick) => tick.kind === 'beat'),
    ).toBe(false)
  })

  it('rejects invalid geometry', () => {
    expect(timelineTicks(0, 400)).toEqual([])
    expect(timelineTicks(10, 0)).toEqual([])
    expect(timelineTicks(Infinity, 400)).toEqual([])
  })
})
