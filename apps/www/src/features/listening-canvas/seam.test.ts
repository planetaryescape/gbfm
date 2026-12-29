import { describe, expect, it } from 'vitest'

import { planSeam, smoothSeam } from './seam'

describe('loop seam preparation', () => {
  it('blends the tail into the start pre-roll without shortening the loop or editing the source', () => {
    const original = Float32Array.from({ length: 4000 }, (_, index) => Math.sin(index / 17))
    const untouched = new Float32Array(original)
    const plan = planSeam(1000, original.length, [1, 3])
    expect(plan).toMatchObject({ start: 1000, end: 3000, frames: 25, edge: 'tail' })

    if (!plan) throw new Error('Missing seam plan')
    const prepared = smoothSeam(original, plan)
    expect(prepared.length).toBe(original.length)
    expect(prepared[2999]).toBe(original[999])
    expect(prepared[1000]).toBe(original[1000])
    expect(prepared.slice(0, 2975)).toEqual(original.slice(0, 2975))
    expect(original).toEqual(untouched)
    expect(Math.max(...prepared.map(Math.abs))).toBeLessThanOrEqual(1)
  })

  it('uses post-roll when the loop starts at the beginning', () => {
    const original = Float32Array.from({ length: 4000 }, (_, index) => Math.cos(index / 31))
    const plan = planSeam(1000, original.length, [0, 3])
    expect(plan?.edge).toBe('head')

    if (!plan) throw new Error('Missing seam plan')
    const prepared = smoothSeam(original, plan)
    expect(prepared[0]).toBe(original[3000])
    expect(prepared[24]).toBe(original[24])
    expect(prepared[2999]).toBe(original[2999])
  })

  it('declicks a full-buffer loop without changing its period or inserting silence', () => {
    const original = new Float32Array(1000)
    original.fill(0.8, 0, 500)
    original.fill(-0.2, 500)
    const plan = planSeam(1000, original.length, [0, 1])
    expect(plan?.edge).toBe('bridge')

    if (!plan) throw new Error('Missing seam plan')
    const prepared = smoothSeam(original, plan)
    expect(prepared.length).toBe(1000)
    expect(prepared[0]).toBeCloseTo(0.3)
    expect(prepared[999]).toBe(prepared[0])
    expect(original[0]).toBeCloseTo(0.8)
    expect(original[999]).toBeCloseTo(-0.2)
  })

  it('uses the same envelope across stems and leaves silent channels finite', () => {
    const plan = planSeam(1000, 4000, [1, 3])

    if (!plan) throw new Error('Missing seam plan')
    const first = Float32Array.from({ length: 4000 }, (_, index) => Math.sin(index / 19))
    const second = first.map((value) => value * 0.5)
    const prepared = smoothSeam(first, plan)
    const quieter = smoothSeam(second, plan)

    for (let index = plan.end - plan.frames; index < plan.end; index++) {
      expect(quieter[index]).toBeCloseTo((prepared[index] ?? 0) * 0.5, 6)
    }

    expect(smoothSeam(new Float32Array(4000), plan).every((value) => value === 0)).toBe(true)
  })

  it('does not prepare invalid or vanishingly short regions', () => {
    expect(planSeam(0, 4000, [1, 3])).toBeNull()
    expect(planSeam(1000, 4000, [3, 1])).toBeNull()
    expect(planSeam(1000, 4000, [1, 1.001])).toBeNull()
    expect(planSeam(1000, 4000, [Number.NaN, 3])).toBeNull()
  })
})
