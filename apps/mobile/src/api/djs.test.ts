import type { PublicProfileResponse } from '@gbfm/api/profile'
import { expect, test } from 'vitest'

import { djFromProfile } from './djs'

const mix = (slug: string, type: 'mix' | 'track', draft: boolean) => ({
  id: slug,
  slug,
  type,
  draft,
  title: slug,
  thumbnailUrl: null,
  showId: null,
})

test('a DJ page keeps published mixes and web links only', () => {
  const profile: PublicProfileResponse = {
    id: 'dj',
    name: 'Fixture DJ',
    username: 'fixture',
    image: null,
    bio: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    socialLinks: [
      { platform: 'soundcloud', url: 'https://example.com/second', position: 1 },
      { platform: 'twitter', url: 'javascript:alert(1)', position: 2 },
      { platform: 'bandcamp', url: 'https://example.com/first', position: 0 },
    ],
    content: {
      mixes: [
        mix('public', 'mix', false),
        mix('private', 'mix', true),
        mix('loop', 'track', false),
      ],
      shows: [],
      editorials: [],
      tweets: [],
    },
  }

  const dj = djFromProfile(profile)

  expect(dj.mixes.map(({ slug }) => slug)).toEqual(['public'])
  expect(dj.socialLinks.map(({ url }) => url)).toEqual([
    'https://example.com/first',
    'https://example.com/second',
  ])
})
