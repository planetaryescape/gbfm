import { describe, expect, it } from 'vitest'

import { PlayerProviderMessage } from './domain'
import { transportStep } from './transport-step'

const tracklist = [
  { title: 'One', timestamp: 0 },
  { title: 'Two', timestamp: 100 },
  { title: 'Three', timestamp: 200 },
]

const step = (time: number, direction: -1 | 1, queue = false) =>
  transportStep({ tracklist, time, direction, queue }).message

const seek = (seconds: number) => PlayerProviderMessage.RequestedSeek({ seconds })

describe('transportStep', () => {
  it('moves between tracklist entries', () => {
    expect(step(150, 1)).toEqual(seek(200))
    expect(step(150, -1)).toEqual(seek(100))
  })

  it('goes to the previous entry when one has only just started', () => {
    expect(step(102, -1)).toEqual(seek(0))
  })

  it('has nowhere to go past the last entry', () => {
    expect(step(250, 1)).toBeNull()
  })

  it('jumps thirty seconds without timestamps', () => {
    expect(transportStep({ tracklist: [], time: 90, direction: -1, queue: false }).message).toEqual(
      PlayerProviderMessage.RequestedJump({ seconds: -30 }),
    )
  })

  it('moves through the queue while Shift is held', () => {
    expect(step(150, 1, true)).toEqual(PlayerProviderMessage.RequestedNext())
    expect(step(150, -1, true)).toEqual(PlayerProviderMessage.RequestedPrevious())
  })
})
