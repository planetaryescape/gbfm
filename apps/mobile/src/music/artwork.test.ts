import { describe, expect, it } from 'vitest'

import { artworkFor, ArtworkSource, isSharedDefaultCover } from './artwork'

const own = 'https://cdn.goosebumps.fm/user-content/own.jpg'

const show = 'https://cdn.goosebumps.fm/user-content/show.jpg'

const shared = 'https://d20tmfka7s58bt.cloudfront.net/gb-default.png'

describe('isSharedDefaultCover', () => {
  it.each([
    [shared, true],
    [`${shared}?w=640`, true],
    ['https://goosebumps.fm/gb-default-v1.webp', true],
    ['https://goosebumps.fm/og-default.png', true],
    ['https://res.cloudinary.com/x/goosebumpsfm/gb55.png', false],
    ['https://cdn.goosebumps.fm/user-content/my-gb-default.png', false],
  ])('%s', (uri, expected) => {
    expect(isSharedDefaultCover(uri)).toBe(expected)
  })
})

describe('artworkFor', () => {
  const texture = ArtworkSource.Texture({ index: 6 })

  it('uses the mix, then its show, then a texture', () => {
    expect(artworkFor({ slug: 'gb62', thumbnailUrl: own, showThumbnailUrl: show })).toEqual(
      ArtworkSource.Remote({ uri: own }),
    )
    expect(artworkFor({ slug: 'gb62', thumbnailUrl: shared, showThumbnailUrl: show })).toEqual(
      ArtworkSource.Remote({ uri: show }),
    )
    expect(artworkFor({ slug: 'gb62', thumbnailUrl: '' })).toEqual(texture)
    expect(artworkFor({ slug: 'gb62', thumbnailUrl: shared })).toEqual(texture)
  })

  it('never loads artwork for a private preview', () => {
    expect(
      artworkFor({ slug: 'gb62', thumbnailUrl: own, showThumbnailUrl: show, draft: true }),
    ).toEqual(texture)
    expect(
      artworkFor({
        slug: 'gb62',
        thumbnailUrl: 'https://cdn.goosebumps.fm/user-content/private/a/cover.jpg',
      }),
    ).toEqual(texture)
  })
})
