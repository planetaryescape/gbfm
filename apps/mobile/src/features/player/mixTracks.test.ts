import { Data } from 'effect'
import { HttpApiError } from 'effect/http-api'
import { AsyncResult } from 'effect/reactivity'
import { expect, test } from 'vitest'

import { canOpenTracklist, MixTracks, mixTracksFrom } from './mixTracks'

const remembered = [{ title: 'Remembered', timestamp: 5 }]

const published = { content: ':::tracklist\n- 00:09 Lone - Sunken\n:::' }

class Offline extends Data.TaggedError('Offline') {}

const offline = new Offline()

const notFound = new HttpApiError.NotFound()

test('the server copy replaces the tracklist kept in the queue', () => {
  expect(mixTracksFrom(remembered, AsyncResult.success(published))).toEqual(
    MixTracks.Ready({ tracks: [{ artist: 'Lone', title: 'Sunken', timestamp: 9 }] }),
  )
})

test('the kept tracklist shows while loading and when the server cannot be reached', () => {
  expect(mixTracksFrom(remembered, AsyncResult.initial(true))).toEqual(
    MixTracks.Ready({ tracks: remembered }),
  )
  expect(mixTracksFrom(remembered, AsyncResult.fail(offline))).toEqual(
    MixTracks.Ready({ tracks: remembered }),
  )
})

test('a mix that is no longer available hides the kept tracklist', () => {
  expect(mixTracksFrom(remembered, AsyncResult.fail(notFound))).toEqual(MixTracks.Missing())
})

test('without a kept tracklist, a failure can be retried', () => {
  const failed = AsyncResult.fail(offline)

  expect(mixTracksFrom(undefined, failed)).toEqual(MixTracks.Unavailable())
  expect(mixTracksFrom([], AsyncResult.waiting(failed))).toEqual(MixTracks.Loading())
})

test('there is no tracklist to open while it is unknown or empty', () => {
  expect(canOpenTracklist(MixTracks.Loading())).toBe(false)
  expect(canOpenTracklist(MixTracks.Ready({ tracks: [] }))).toBe(false)
  expect(canOpenTracklist(MixTracks.Unavailable())).toBe(true)
})
