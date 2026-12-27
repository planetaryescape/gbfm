import { expect, test } from 'vitest'

import { playerLinks } from './playerLinks'

const track = { type: 'mix', slug: 'gb-66' }

const detail = {
  draft: false,
  show: { slug: 'main-show', title: 'Main Show' },
  creators: [
    { name: 'A DJ', username: 'a-dj' },
    { name: 'No page', username: null },
  ],
}

test('a private preview offers nothing to share or open', () => {
  const none = { shareUrl: null, pages: [] }

  expect(playerLinks({ track, detail, isPrivate: true })).toEqual(none)
  expect(playerLinks({ track, detail: { ...detail, draft: true }, isPrivate: false })).toEqual(none)
})

test('a published mix can be shared and leads to its mix, show and DJ pages', () => {
  const links = playerLinks({ track, detail, isPrivate: false })

  expect(links.shareUrl).toBe('https://goosebumps.fm/mixes/gb-66')
  expect(links.pages.map((page) => page.title)).toEqual([
    'Go to mix',
    'Go to Main Show',
    'Go to A DJ',
  ])
})
