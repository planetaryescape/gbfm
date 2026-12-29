import { expect, test } from 'vitest'

import { timedTracks, trackRowHeight } from './timedTracks'

const lengths = (timestamps: ReadonlyArray<number | undefined>, duration?: number) =>
  timedTracks(
    timestamps.map((timestamp) =>
      timestamp === undefined ? { title: 'Untimed' } : { title: 'Timed', timestamp },
    ),
    duration,
  ).map(({ startsAt, seconds }) => [startsAt, seconds])

test('measures each track to the next later timestamp', () => {
  expect(lengths([5, 149, 258])).toEqual([
    [5, 144],
    [149, 109],
    [258, null],
  ])
})

test('the last track runs to the end only when the length is known', () => {
  expect(lengths([0, 300], 480)).toEqual([
    [0, 300],
    [300, 180],
  ])
})

test('untimed, repeated and out of order entries never give a negative length', () => {
  expect(lengths([0, undefined, 60, 60, 30, 200])).toEqual([
    [0, 60],
    [null, null],
    [60, 140],
    [60, 140],
    [30, 170],
    [200, null],
  ])
})

test('a timestamp at or past the end cannot be started', () => {
  expect(lengths([0, 480, 900], 480)).toEqual([
    [0, 480],
    [null, null],
    [null, null],
  ])
})

test('longer tracks get taller rows between the tap target and a ceiling', () => {
  expect(trackRowHeight(null)).toBe(44)
  expect(trackRowHeight(26)).toBe(44)
  expect(trackRowHeight(333)).toBe(78)
  expect(trackRowHeight(3600)).toBe(120)
})
