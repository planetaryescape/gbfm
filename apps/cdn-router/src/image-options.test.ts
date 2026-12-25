import { describe, expect, test } from 'vitest'

import { parseImageOptions } from './image-options'

describe('parseImageOptions', () => {
  test('accepts bounded responsive image options and snaps quality to rungs', () => {
    const result = parseImageOptions(new URL('https://cdn.example/image.jpg?w=640&q=75&f=avif'))

    expect(result).toEqual({ width: 640, quality: 80, format: 'avif' })
  })

  test.each([
    ['https://cdn.example/image.jpg?w=30&q=25&f=webp', { width: 64, quality: 25, format: 'webp' }],
    ['https://cdn.example/image.jpg?w=96&q=40&f=webp', { width: 160, quality: 25, format: 'webp' }],
    [
      'https://cdn.example/image.jpg?w=240&q=41&f=webp',
      { width: 320, quality: 80, format: 'webp' },
    ],
    ['https://cdn.example/image.jpg?w=480&f=jpeg', { width: 640, quality: 80, format: 'jpeg' }],
    [
      'https://cdn.example/image.jpg?w=720&q=80&f=webp',
      { width: 768, quality: 80, format: 'webp' },
    ],
    [
      'https://cdn.example/image.jpg?w=960&q=90&f=webp',
      { width: 1280, quality: 80, format: 'webp' },
    ],
    ['https://cdn.example/image.jpg?w=1536&f=avif', { width: 2048, quality: 80, format: 'avif' }],
  ])('snaps %s to fixed rungs', (url, expected) => {
    expect(parseImageOptions(new URL(url))).toEqual(expected)
  })

  test.each([
    'https://cdn.example/image.jpg',
    'https://cdn.example/image.jpg?w=0',
    'https://cdn.example/image.jpg?w=2049',
    'https://cdn.example/image.jpg?w=640&q=101',
    'https://cdn.example/image.jpg?w=640&f=gif',
  ])('rejects invalid options in %s', (url) => {
    expect(parseImageOptions(new URL(url))).toBeNull()
  })
})
