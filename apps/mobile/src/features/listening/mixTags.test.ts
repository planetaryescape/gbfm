import { expect, test } from 'vitest'

import { mixTags, withTag } from './mixTags'

const mixes = [
  { slug: 'a', tags: ['drywall', 'bass'] },
  { slug: 'b', tags: ['ambient', 'ambient'] },
  { slug: 'c', tags: null },
  { slug: 'd', tags: ['bass'] },
]

test('lists each tag once, most used first, then by name', () => {
  expect(mixTags(mixes)).toEqual(['bass', 'ambient', 'drywall'])
})

test('narrows to one tag, and shows every mix without one', () => {
  expect(withTag(mixes, 'bass').map((mix) => mix.slug)).toEqual(['a', 'd'])
  expect(withTag(mixes, null)).toHaveLength(4)
})
