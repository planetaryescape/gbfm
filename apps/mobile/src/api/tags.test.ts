import { Effect } from 'effect'
import { expect, test } from 'vitest'

import { everyPage, rankTags } from './tags'

test('tags found in more kinds of content come first, then by name', () => {
  expect(
    rankTags([
      ['drywall', 'ambient', 'ambient'],
      ['techno', 'ambient'],
      ['techno', 'ambient', 'club'],
    ]),
  ).toEqual(['ambient', 'techno', 'club', 'drywall'])
})

test('reads every page and refuses to pass off a short list as complete', async () => {
  const items = ['a', 'b', 'c', 'd', 'e']

  const page = (offset: number) =>
    Effect.succeed({
      data: items.slice(offset, offset + 2),
      pagination: { hasMore: offset + 2 < items.length },
    })

  expect(await Effect.runPromise(everyPage(page))).toEqual(items)

  const stuck = everyPage((offset) =>
    Effect.succeed({ data: offset === 0 ? ['a'] : [], pagination: { hasMore: true } }),
  )

  expect(await Effect.runPromise(Effect.isFailure(stuck))).toBe(true)
})
