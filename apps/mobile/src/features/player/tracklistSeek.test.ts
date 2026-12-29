import { expect, test } from 'vitest'

import { canSeekTrackTimestamp } from './tracklistSeek'

test('only known timestamps within a loaded duration can seek', () => {
  expect(canSeekTrackTimestamp(0, 30)).toBe(true)
  expect(canSeekTrackTimestamp(30, 30)).toBe(true)
  expect(canSeekTrackTimestamp(undefined, 30)).toBe(false)
  expect(canSeekTrackTimestamp(31, 30)).toBe(false)
  expect(canSeekTrackTimestamp(10, 0)).toBe(false)
  expect(canSeekTrackTimestamp(Number.NaN, 30)).toBe(false)
})
