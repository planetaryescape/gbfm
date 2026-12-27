import { EditorialPostSummary } from '@gbfm/api/post'
import { expect, test } from 'vitest'

import { splitFeatured } from './featured'

const summary = (id: string, thumbnailUrl: string | null) =>
  EditorialPostSummary.make({
    id,
    slug: id,
    title: id,
    description: null,
    thumbnailUrl,
    creators: [],
    tags: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  })

test('the first editorial with its own picture is featured without reordering the others', () => {
  const plain = summary('plain', null)
  const shared = summary('shared', 'https://example.com/gb-default-v2.webp')
  const pictured = summary('pictured', 'https://example.com/picture.jpg')
  const older = summary('older', 'https://example.com/older.jpg')

  expect(splitFeatured([plain, shared, pictured, older])).toEqual({
    featured: pictured,
    rest: [plain, shared, older],
  })
  expect(splitFeatured([plain, shared])).toEqual({ featured: null, rest: [plain, shared] })
  expect(splitFeatured([])).toEqual({ featured: null, rest: [] })
})
