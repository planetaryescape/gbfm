import { describe, expect, it } from 'vitest'

import { spotlightBannerUrl } from './artwork'
import { spotlightBannerSrcset } from './spotlight-banner'
import { renderSpotlightBanner } from './ssr-fixture.test-support'
import { attribute, element, findAll, first, hasClass } from './ssr-html.test-support'

const source = 'https://cdn.goosebumps.fm/user-content/public/banner.jpg'

describe('spotlight banner delivery', () => {
  it('keeps every responsive candidate inside the existing CDN width contract', () => {
    expect(spotlightBannerUrl(source)).toBe(`${source}?w=2048&q=80&f=webp`)
    expect(spotlightBannerSrcset(source)).toBe(
      [480, 768, 1024, 1280, 1536, 2048]
        .map((width) => `${source}?w=${width}&q=80&f=webp ${width}w`)
        .join(', '),
    )
  })

  it('renders an immediately discoverable preview and a prioritized responsive image', async () => {
    const frame = element(await renderSpotlightBanner(source))
    const images = findAll(frame, 'img')
    expect(images).toHaveLength(2)
    expect(findAll(frame, 'span').some((node) => hasClass(node, 'spotlight-banner'))).toBe(true)
    expect(attribute(first(images), 'src')).toBe(`${source}?w=64&q=80&f=webp`)
    expect(attribute(first(images), 'alt')).toBe('')
    const full = images.find((image) => hasClass(image, 'spotlight-banner-image'))
    expect(full?.attributes).toMatchObject({
      src: spotlightBannerUrl(source),
      srcset: spotlightBannerSrcset(source),
      sizes: '100vw',
      width: '2400',
      height: '800',
      loading: 'eager',
      fetchpriority: 'high',
      decoding: 'async',
      alt: 'Record collage',
    })

    const preview = findAll(frame, 'span').find((node) =>
      hasClass(node, 'spotlight-banner-preview'),
    )

    expect(preview && attribute(preview, 'aria-hidden')).toBe('true')
  })

  it.each(['https://example.com/banner.jpg', '/banner.webp'])(
    'leaves external and local image %s unchanged without duplicate downloads',
    async (src) => {
      const images = findAll(element(await renderSpotlightBanner(src)), 'img')
      expect(images).toHaveLength(1)
      expect(attribute(first(images), 'src')).toBe(src)
      expect(attribute(first(images), 'srcset')).toBeUndefined()
    },
  )

  it('keeps private banners inert and never requests a public preview', async () => {
    const src = 'https://cdn.goosebumps.fm/user-content/private/owner/banner.webp'
    const images = findAll(element(await renderSpotlightBanner(src)), 'img')
    expect(images).toHaveLength(1)
    expect(attribute(first(images), 'data-private-media-src')).toBe(src)
    expect(attribute(first(images), 'src')).toBeUndefined()
    expect(attribute(first(images), 'srcset')).toBeUndefined()
  })
})
