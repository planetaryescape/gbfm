import { expect, test } from 'vitest'

import { tweetLine } from './tweetLine'

const now = new Date('2026-12-01T12:00:00.000Z')

const tweet = {
  title: null,
  content: 'Love this track.',
  creators: [{ id: 'one', name: 'Fixture Writer', username: 'fixture', image: null }],
  createdAt: '2026-11-16T12:00:00.000Z',
}

test('a title that only repeats the author is left out', () => {
  expect(tweetLine({ ...tweet, title: 'Fixture Writer' }, now)).toEqual({
    title: 'Love this track.',
    detail: 'Fixture Writer, 16 Nov',
  })
})

test('a real title stays, and an empty tweet still has something to tap', () => {
  expect(tweetLine({ ...tweet, title: 'On jazz', content: null }, now).title).toBe('On jazz')
  expect(tweetLine({ ...tweet, title: 'Fixture Writer', content: null }, now).title).toBe('Tweet')
})
