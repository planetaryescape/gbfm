import { MicroPostTimelineMonth } from '@gbfm/api/navigation'
import { Schema } from 'effect'
import { expect, test } from 'vitest'

import { monthGrid, monthOf } from './monthGrid'

test('the month sheet orders years newest first and disables gaps without inventing destinations', () => {
  const timeline = Schema.decodeUnknownSync(Schema.Array(MicroPostTimelineMonth))([
    { month: '2024-11', total: 2, unread: 1, newestSlug: 'november' },
    { month: '2026-02', total: 1, unread: 0, newestSlug: 'february' },
    { month: '2024-01', total: 3, unread: 2, newestSlug: 'january' },
  ])

  const grid = monthGrid(timeline)

  expect(grid.map(({ year }) => year)).toEqual(['2026', '2024'])
  expect(grid[0]?.months).toHaveLength(12)
  expect(grid[0]?.months[0]).toEqual({ month: '2026-01', name: 'January', slug: null })
  expect(grid[0]?.months[1]).toEqual({ month: '2026-02', name: 'February', slug: 'february' })
  expect(grid[1]?.months[10]?.slug).toBe('november')
  expect(monthGrid([])).toEqual([])
})

test('the highlighted month follows the UTC timeline across local date boundaries', () => {
  expect(monthOf('2026-03-01T00:15:00+02:00')).toBe('2026-02')
  expect(monthOf('2026-02-28T23:15:00-02:00')).toBe('2026-03')
})
