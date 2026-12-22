import { describe, expect, test } from 'vitest'

import { cdnImageUrl, progressiveImageSources } from './imageUrl'

describe('progressive CDN image URLs', () => {
  test('rewrites public cdn.goosebumps.fm images into low-quality preview and sized full webp URLs', () => {
    const src = 'https://cdn.goosebumps.fm/thumbnails/mix-52.jpg'
    const result = progressiveImageSources(src, 720)

    expect(result.progressive).toBe(true)
    expect(result.previewUri).toBe(
      'https://cdn.goosebumps.fm/thumbnails/mix-52.jpg?w=64&q=25&f=webp',
    )
    expect(result.fullUri).toBe('https://cdn.goosebumps.fm/thumbnails/mix-52.jpg?w=720&q=80&f=webp')
  })

  test('leaves private CDN paths and external artwork URLs untouched', () => {
    const privateUrl = 'https://cdn.goosebumps.fm/user-content/private/draft/cover.webp'
    const spotifyUrl = 'https://i.scdn.co/image/ab67616d0000b273fixture'

    expect(progressiveImageSources(privateUrl, 640)).toEqual({
      previewUri: null,
      fullUri: privateUrl,
      progressive: false,
    })

    expect(progressiveImageSources(spotifyUrl, 640)).toEqual({
      previewUri: null,
      fullUri: spotifyUrl,
      progressive: false,
    })

    expect(cdnImageUrl('not-a-url', { width: 320 })).toBe('not-a-url')
  })
})
