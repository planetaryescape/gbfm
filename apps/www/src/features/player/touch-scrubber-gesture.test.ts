import { describe, expect, it } from 'vitest'

import { touchScrubberPoint } from './touch-scrubber-gesture'

describe('touchScrubberPoint', () => {
  it('maps the flat rail linearly at start, quarters and end', () => {
    expect(touchScrubberPoint(10, 10, 320, 120)).toEqual({ ratio: 0, seconds: 0 })
    expect(touchScrubberPoint(90, 10, 320, 120)).toEqual({ ratio: 0.25, seconds: 30 })
    expect(touchScrubberPoint(170, 10, 320, 120)).toEqual({ ratio: 0.5, seconds: 60 })
    expect(touchScrubberPoint(330, 10, 320, 120)).toEqual({ ratio: 1, seconds: 120 })
  })

  it('clamps pointer movement beyond the rail and rounds to tenths of a second', () => {
    expect(touchScrubberPoint(-50, 10, 320, 60)).toEqual({ ratio: 0, seconds: 0 })
    expect(touchScrubberPoint(500, 10, 320, 60)).toEqual({ ratio: 1, seconds: 60 })
    expect(touchScrubberPoint(10 + 320 * 0.125, 10, 320, 30)).toEqual({
      ratio: 0.125,
      seconds: 3.8,
    })
  })

  it('rejects invalid widths, durations and coordinates', () => {
    expect(touchScrubberPoint(10, 10, 0, 120)).toBeNull()
    expect(touchScrubberPoint(10, 10, -1, 120)).toBeNull()
    expect(touchScrubberPoint(10, 10, 320, 0)).toBeNull()
    expect(touchScrubberPoint(10, 10, 320, -10)).toBeNull()
    expect(touchScrubberPoint(10, 10, 320, Number.NaN)).toBeNull()
    expect(touchScrubberPoint(10, 10, 320, Number.POSITIVE_INFINITY)).toBeNull()
    expect(touchScrubberPoint(Number.NaN, 10, 320, 120)).toBeNull()
    expect(touchScrubberPoint(10, Number.POSITIVE_INFINITY, 320, 120)).toBeNull()
  })
})
