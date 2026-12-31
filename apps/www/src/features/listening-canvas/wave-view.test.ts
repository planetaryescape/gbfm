import { describe, expect, test } from 'vitest'

import { frameLoop, loudness, panView, revealTime, zoomView } from './wave-view'

describe('waveform view', () => {
  test('zooms around the pointer', () => {
    expect(zoomView({ start: 0, size: 30 }, 2, 10, 30)).toEqual({ start: 5, size: 15 })
  })

  test('returns to the whole clip when zoomed out past it', () => {
    expect(zoomView({ start: 5, size: 15 }, 0.25, 10, 30)).toBeNull()
  })

  test('stops at the closest zoom', () => {
    expect(zoomView({ start: 5, size: 0.3 }, 10, 5, 30)?.size).toBe(0.25)
  })

  test('keeps panning inside the clip', () => {
    expect(panView({ start: 5, size: 10 }, 40, 30)).toEqual({ start: 20, size: 10 })
    expect(panView({ start: 5, size: 10 }, -40, 30)).toEqual({ start: 0, size: 10 })
  })

  test('frames a loop with room either side', () => {
    expect(frameLoop([10, 20], 30)).toEqual({ start: 8.5, size: 13 })
    expect(frameLoop([0, 30], 30)).toBeNull()
  })

  test('scrolls only as far as needed to reveal a time', () => {
    const view = { start: 5, size: 10 }

    expect(revealTime(view, 8, 30)).toBe(view)
    expect(revealTime(view, 17, 30)).toEqual({ start: 7, size: 10 })
    expect(revealTime(view, 3, 30)).toEqual({ start: 3, size: 10 })
  })

  test('measures only the requested slice', () => {
    const samples = new Float32Array(1000).fill(0.5, 500, 600)

    expect(loudness(samples, 1000, 0.5, 0.6)).toBeCloseTo(0.5)
    expect(loudness(samples, 1000, 0, 0.4)).toBe(0)
  })
})
