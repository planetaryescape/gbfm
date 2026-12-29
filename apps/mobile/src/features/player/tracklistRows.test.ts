import { expect, test } from 'vitest'

import { tracklistRows } from './tracklistRows'

test('track identities survive insertion and reordering of other entries', () => {
  const first = { title: 'Intro', artist: 'One', timestamp: 0 }
  const later = { title: 'Intro', artist: 'One', timestamp: 90 }
  const otherArtist = { title: 'Intro', artist: 'Two', timestamp: 90 }
  const original = tracklistRows([first, later, otherArtist])
  const updated = tracklistRows([{ title: 'New track' }, otherArtist, first, later])

  expect(new Set(original.map((row) => row.key)).size).toBe(3)
  expect(updated[1]?.key).toBe(original[2]?.key)
  expect(updated[2]?.key).toBe(original[0]?.key)
  expect(updated[3]?.key).toBe(original[1]?.key)
})

test('repeated untimed entries have distinct identities without changing their contents', () => {
  const repeated = { title: 'Unknown track' }
  const rows = tracklistRows([repeated, { title: 'Interlude' }, repeated])

  const updated = tracklistRows([
    { title: 'New track' },
    repeated,
    { title: 'Interlude' },
    repeated,
  ])

  expect(new Set(rows.map((row) => row.key)).size).toBe(3)
  expect(rows.map((row) => row.entry)).toEqual([repeated, { title: 'Interlude' }, repeated])
  expect(updated[1]?.key).toBe(rows[0]?.key)
  expect(updated[3]?.key).toBe(rows[2]?.key)
})
