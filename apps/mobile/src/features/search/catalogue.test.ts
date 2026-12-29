import { expect, test } from 'vitest'

import { listedMixes, mixesTagged, openingTab } from './catalogue'

const mix = (slug: string) => ({ id: slug, slug, title: slug, content: `tracks of ${slug}` })

test('found mixes follow the catalogue order, and unknown ones are kept at the end', () => {
  const hits = [
    { id: 'new', slug: 'new', title: null },
    { id: 'older', slug: 'older', title: 'older' },
    { id: 'newer', slug: 'newer', title: 'newer' },
  ]

  expect(listedMixes(hits, [mix('newer'), mix('unrelated'), mix('older')])).toEqual([
    mix('newer'),
    mix('older'),
    { id: 'new', slug: 'new', title: 'new', content: '' },
  ])
})

test('a tag matches whole tags, whatever separates their words', () => {
  const mixes = [
    { slug: 'spaced', tags: ['Dub Techno'] },
    { slug: 'partial', tags: ['techno', 'dub'] },
    { slug: 'untagged', tags: null },
  ]

  expect(mixesTagged(mixes, 'dub_techno').map(({ slug }) => slug)).toEqual(['spaced'])
})

test('a tag page opens on the first kind with something in it', () => {
  expect(openingTab({ mixes: 0, tweets: 3, editorial: 1 })).toBe('tweets')
  expect(openingTab({ mixes: null, tweets: 3, editorial: 1 })).toBe('mixes')
  expect(openingTab({ mixes: 0, tweets: null, editorial: 1 })).toBe('tweets')
  expect(openingTab({ mixes: 0, tweets: 0, editorial: 0 })).toBe('mixes')
})
