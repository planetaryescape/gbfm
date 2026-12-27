import { makeStaticSiteMetadata } from '@gbfm/site-metadata'
import { expect, test } from 'vitest'

import { PageDocument } from '../domain/page'
import { ShowsDocument } from '../domain/shows'
import { isPublicPageDocument } from './routed-application'

const show = (draft: boolean) => ({
  id: draft ? 'draft-show' : 'public-show',
  title: draft ? 'Draft show' : 'Public show',
  description: null,
  thumbnailUrl: null,
  bannerImageUrl: null,
  slug: draft ? 'draft-show' : 'public-show',
  content: '',
  draft,
  tags: [],
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
  hosts: [],
})

const episode = (draft: boolean) => ({
  id: draft ? 'draft-episode' : 'public-episode',
  title: draft ? 'Draft episode' : 'Public episode',
  description: null,
  thumbnailUrl: null,
  bannerImageUrl: null,
  slug: draft ? 'draft-episode' : 'public-episode',
  createdAt: '2026-12-27T00:00:00.000Z',
  updatedAt: '2026-12-27T00:00:00.000Z',
  draft,
  tags: [],
  content: '',
  type: 'mix' as const,
  url: 'https://example.com/episode.mp3',
  showId: 'show-1',
  episodeNumber: 1,
  playCount: 0,
  creators: [],
})

const page = (shows: ShowsDocument | null) =>
  PageDocument.make({
    url: 'https://goosebumps.fm/shows',
    status: 200,
    principal: null,
    principalKnown: true,
    items: [],
    title: 'Shows',
    description: 'Fixture shows',
    requestId: 'request-fixture',
    renderedAt: 1,
    skipSeen: false,
    tweet: null,
    neighbours: null,
    dashboard: null,
    profile: null,
    shows,
    changelog: null,
    publicAction: null,
    metadata: makeStaticSiteMetadata('Shows', 'Fixture shows', '/shows'),
    failure: null,
  })

test('treats only fully published show documents as public for retention and prefetch', () => {
  const published = ShowsDocument.make({
    shows: [show(false)],
    selectedSlug: 'public-show',
    episodes: {
      data: [episode(false)],
      pagination: { total: 1, limit: 20, offset: 0, hasMore: false },
    },
  })

  const draftShow = ShowsDocument.make({
    shows: [show(true)],
    selectedSlug: 'draft-show',
    episodes: null,
  })

  const draftEpisode = ShowsDocument.make({
    shows: [show(false)],
    selectedSlug: 'public-show',
    episodes: {
      data: [episode(true)],
      pagination: { total: 1, limit: 20, offset: 0, hasMore: false },
    },
  })

  expect(isPublicPageDocument(page(published))).toBe(true)
  expect(isPublicPageDocument(page(draftShow))).toBe(false)
  expect(isPublicPageDocument(page(draftEpisode))).toBe(false)
  expect(
    isPublicPageDocument({
      ...page(published),
      principal: { id: 'owner', name: null, username: null, role: null },
    }),
  ).toBe(false)
})
