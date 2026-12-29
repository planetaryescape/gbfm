import { expect, it } from 'vitest'

import { groupByYear } from './groupByYear'

it('groups newest first, splitting on the calendar year', () => {
  const mix = (id: string, createdAt: string) => ({ id, createdAt })

  const sections = groupByYear([
    mix('new-year', '2024-01-01T00:00:00.000Z'),
    mix('latest', '2026-06-21T21:33:27.097Z'),
    mix('year-end', '2023-12-31T23:59:59.000Z'),
    mix('summer', '2024-08-03T00:00:00.000Z'),
  ])

  expect(sections.map(({ title, data }) => [title, data.map((item) => item.id)])).toEqual([
    ['2026', ['latest']],
    ['2024', ['summer', 'new-year']],
    ['2023', ['year-end']],
  ])
})
