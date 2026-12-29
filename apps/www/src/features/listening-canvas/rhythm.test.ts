import { Option, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { CanvasRhythm, rhythmLabel } from './rhythm'

describe('rhythm measurements', () => {
  it('shows beat grouping without inventing a notation denominator', () => {
    expect(
      rhythmLabel({
        status: 'candidate',
        bpm: 83.4,
        beatsPerBar: 4,
        beats: [0.5, 1.2],
        downbeats: [0.5],
      }),
    ).toBe('~83 BPM · 4 beats/bar (estimate)')
    expect(rhythmLabel(undefined)).toBe('')
  })

  it('does not present a disputed meter as a finding', () => {
    expect(
      rhythmLabel({
        status: 'review',
        bpm: 91,
        beatsPerBar: 3,
        beats: [],
        downbeats: [],
      }),
    ).toBe('~91 BPM')
  })

  it('keeps half-time readings explicit instead of assigning a time signature', () => {
    expect(
      rhythmLabel({
        status: 'review',
        bpm: null,
        beatsPerBar: null,
        beats: [],
        downbeats: [],
        pulseOptions: [
          { bpm: 130, beatsPerBar: 4 },
          { bpm: 65, beatsPerBar: 2 },
        ],
      }),
    ).toBe('2 or 4 pulses/bar · ~65 or ~130 BPM')
  })

  it('rejects invalid event times, tempos and fractional bar counts at the boundary', () => {
    const base = { status: 'candidate', bpm: 90, beatsPerBar: 4, beats: [0.1], downbeats: [0.1] }
    const parse = Schema.decodeUnknownOption(CanvasRhythm)
    expect(Option.isSome(parse(base))).toBe(true)

    for (const invalid of [
      { ...base, bpm: -1 },
      { ...base, bpm: Number.POSITIVE_INFINITY },
      { ...base, beats: [-0.1] },
      { ...base, beatsPerBar: 3.5 },
      { ...base, beatsPerBar: null },
      { ...base, pulseOptions: [{ bpm: -65, beatsPerBar: 2 }] },
    ]) {
      expect(Option.isNone(parse(invalid))).toBe(true)
    }
  })
})
