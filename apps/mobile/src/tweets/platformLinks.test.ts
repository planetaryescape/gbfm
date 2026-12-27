import { expect, test } from 'vitest'

import { platformLinks } from './platformLinks'

test('music menus prioritise Spotify, deduplicate providers and reject unsafe destinations', () => {
  expect(
    platformLinks([
      { platform: 'bandcamp', url: 'https://example.bandcamp.com/album/one' },
      { platform: 'spotify', url: 'javascript:alert(1)' },
      { platform: 'spotify', url: 'https://open.spotify.com/album/one' },
      { platform: 'bandcamp', url: 'https://example.bandcamp.com/album/two' },
      { platform: 'website', url: 'https://user:password@example.com' },
    ]),
  ).toEqual([
    { label: 'Open in Spotify', url: 'https://open.spotify.com/album/one' },
    { label: 'Open in Bandcamp', url: 'https://example.bandcamp.com/album/one' },
  ])
})
