import { describe, expect, it } from 'vitest'

import { lastStop, recordVisit, rememberWalk, trailLegs, visitNumbers } from './trail'

const CURVE = { bend: 100, spacing: 500 }

describe('listening trail', () => {
  it('records every move, including returns, but not replays of the same track', () => {
    const visits = ['a', 'a', 'b', 'a'].reduce<ReadonlyArray<string>>(recordVisit, [])

    expect(visits).toEqual(['a', 'b', 'a'])
    expect([...visitNumbers(visits)]).toEqual([
      ['a', [1, 3]],
      ['b', [2]],
    ])
  })

  it('updates the walk in progress and forgets the oldest', () => {
    const walks = Array.from({ length: 20 }, (_, index) => ({ startedAt: index, stops: ['a'] }))
    const extended = rememberWalk(walks, { startedAt: 19, stops: ['a', 'b'] })

    expect(extended).toHaveLength(20)
    expect(extended.at(-1)?.stops).toEqual(['a', 'b'])

    const next = rememberWalk(extended, { startedAt: 20, stops: ['c'] })

    expect(next).toHaveLength(20)
    expect(next[0]?.startedAt).toBe(1)
  })

  it('leaves off at the latest stop that is still on the map', () => {
    const walks = [
      { startedAt: 1, stops: ['a'] },
      { startedAt: 2, stops: ['b', 'c', 'removed'] },
    ]

    expect(lastStop(walks, (id) => id !== 'removed')).toBe('c')
    expect(lastStop([], () => true)).toBeUndefined()
  })

  it('draws nothing until a second track is visited', () => {
    expect(trailLegs([], CURVE)).toEqual([])
    expect(trailLegs([{ x: 0, y: 0 }], CURVE)).toEqual([])
  })

  it('points arrows the way the listener travelled', () => {
    const [out, back] = trailLegs(
      [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 0, y: 0 },
      ],
      CURVE,
    )

    expect(out?.arrows.map((arrow) => arrow.angle)).toEqual([0])
    expect(Math.abs(back?.arrows[0]?.angle ?? 0)).toBe(180)
  })

  it('bows a return trip to the other side so both directions stay visible', () => {
    const [out, back] = trailLegs(
      [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
        { x: 0, y: 0 },
      ],
      CURVE,
    )

    expect(out?.arrows[0]?.y).toBeLessThan(0)
    expect(back?.arrows[0]?.y).toBeGreaterThan(0)
  })

  it('repeats arrows along long legs and survives stacked covers', () => {
    const [long, stacked] = trailLegs(
      [
        { x: 0, y: 0 },
        { x: 2000, y: 0 },
        { x: 2000, y: 0 },
      ],
      CURVE,
    )

    expect(long?.arrows).toHaveLength(4)
    expect(stacked).toEqual({ path: '', arrows: [] })
  })
})
