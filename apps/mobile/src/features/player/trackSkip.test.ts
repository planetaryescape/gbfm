import { describe, expect, test } from 'vitest'

import { currentTrackIndex, nextTrackIndex, skipBack, skipForward, SkipTarget } from './trackSkip'

const tracks = [{ timestamp: 5 }, { timestamp: 134 }, {}, { timestamp: 680 }]

const at = (position: number, queueHasMore = false) => ({
  tracks,
  position,
  duration: 900,
  queueHasMore,
})

const seek = (seconds: number) => SkipTarget.Seek({ seconds })

describe('a mix with a timed tracklist', () => {
  test('next moves to the following track and passes tracks without a time', () => {
    expect(skipForward(at(0))).toEqual(seek(5))
    expect(skipForward(at(60, true))).toEqual(seek(134))
    expect(skipForward(at(200))).toEqual(seek(680))
    expect(nextTrackIndex(tracks, 200)).toBe(3)
  })

  test('next leaves for the queue only after the last track', () => {
    expect(skipForward(at(700, true))).toEqual(SkipTarget.Queue())
    expect(skipForward(at(700))).toEqual(SkipTarget.None())
  })

  test('a seek that lands just short of a track counts as being on it', () => {
    expect(currentTrackIndex(tracks, 133.7)).toBe(1)
    expect(skipForward(at(133.7))).toEqual(seek(680))
    expect(currentTrackIndex(tracks, 133)).toBe(0)
  })

  test('previous steps to the previous timestamp, even in the middle of a track', () => {
    expect(skipBack(at(140, true))).toEqual(seek(5))
    expect(skipBack(at(136, true))).toEqual(seek(5))
    expect(skipBack(at(681, true))).toEqual(seek(134))
  })

  test('previous reaches the queue from the start of the first track', () => {
    expect(skipBack(at(6, true))).toEqual(SkipTarget.Queue())
    expect(skipBack(at(6))).toEqual(seek(5))
  })

  test('nothing skips the whole mix while its length is unknown', () => {
    expect(skipForward({ ...at(60, true), duration: 0 })).toEqual(SkipTarget.None())
    expect(skipBack({ ...at(60, true), duration: 0 })).toEqual(SkipTarget.None())
  })

  test('a time past the end of the audio is not a place to seek', () => {
    expect(skipForward({ ...at(200, true), duration: 600 })).toEqual(SkipTarget.Queue())
  })
})

test('a mix without times moves through the queue', () => {
  const untimed = { ...at(300, true), tracks: [{}, {}] }

  expect(skipForward(untimed)).toEqual(SkipTarget.Queue())
  expect(skipBack(untimed)).toEqual(SkipTarget.Queue())
  expect(skipBack({ ...untimed, queueHasMore: false })).toEqual(SkipTarget.None())
})
