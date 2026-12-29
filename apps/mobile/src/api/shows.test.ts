import { Api } from '@gbfm/api/api'
import { Effect, Exit } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { describe, expect, it } from 'vitest'

import {
  getShowEpisodesWithClient,
  getShowsWithClient,
  getVisibleShowsWithClient,
  type Show,
  type ShowEpisode,
} from './shows'

const episodes = Array.from({ length: 101 }, (_, index): ShowEpisode => ({
  id: `episode-${index}`,
  title: `Episode ${index}`,
  slug: `episode-${index}`,
  url: `https://cdn.example/episode-${index}.mp3`,
  type: 'mix',
  description: null,
  thumbnailUrl: null,
  bannerImageUrl: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  draft: false,
  tags: null,
  content: '',
  showId: null,
  episodeNumber: index,
  playCount: 0,
  creators: [],
  artists: [],
}))

const show = (slug: string, draft = false): Show => ({
  id: slug,
  title: slug,
  description: null,
  thumbnailUrl: null,
  bannerImageUrl: null,
  slug,
  content: '',
  draft,
  tags: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  hosts: [],
})

const showListFixture = (visibility: 'public' | 'visible') => {
  const requests: Array<string> = []
  const shows = Array.from({ length: 101 }, (_, index) => show(`show-${index}`, index === 1))

  const httpClient = HttpClient.make((request, url) => {
    requests.push(`${url.pathname}${url.search}`)
    const offset = Number(url.searchParams.get('offset'))
    const limit = Number(url.searchParams.get('limit'))

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({
          data: shows.slice(offset, offset + limit),
          pagination: {
            total: shows.length,
            offset,
            limit,
            hasMore: offset + limit < shows.length,
          },
        }),
      ),
    )
  })

  const load = HttpApiClient.make(Api, { baseUrl: 'https://api.example' }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.flatMap((client) =>
      visibility === 'public'
        ? getShowsWithClient(client.shows)
        : getVisibleShowsWithClient(client.shows),
    ),
  )

  return { load, requests }
}

const fixture = (secondPage: 'ready' | 'unavailable' | 'empty' | 'stalled' = 'ready') => {
  const requests: Array<string> = []

  const httpClient = HttpClient.make((request, url) => {
    requests.push(`${url.pathname}${url.search}`)
    const offset = Number(url.searchParams.get('offset'))
    const limit = Number(url.searchParams.get('limit'))
    const stalled = secondPage === 'stalled' && offset === 50

    const response =
      secondPage === 'unavailable' && offset === 50
        ? new Response(null, { status: 500 })
        : Response.json({
            data:
              stalled || (secondPage === 'empty' && offset === 50)
                ? []
                : episodes.slice(offset, offset + limit),
            pagination: stalled
              ? { total: episodes.length, offset: 0, limit, hasMore: true }
              : {
                  total: episodes.length,
                  offset,
                  limit,
                  hasMore: offset + limit < episodes.length,
                },
          })

    return Effect.succeed(HttpClientResponse.fromWeb(request, response))
  })

  const load = HttpApiClient.make(Api, { baseUrl: 'https://api.example' }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.flatMap((client) => getShowEpisodesWithClient(client.shows, 'radio')),
  )

  return { requests, load }
}

describe('show lists', () => {
  it('reads every published show page without drafts', async () => {
    const { load, requests } = showListFixture('public')
    const result = await Effect.runPromise(load)

    expect(result).toHaveLength(100)
    expect(result.some(({ slug }) => slug === 'show-1')).toBe(false)
    expect(result.at(-1)?.slug).toBe('show-100')
    expect(requests).toEqual(['/api/shows?limit=100&offset=0', '/api/shows?limit=100&offset=100'])
  })

  it('reads every visible show page including the signed-in drafts', async () => {
    const { load, requests } = showListFixture('visible')
    const result = await Effect.runPromise(load)

    expect(result).toHaveLength(101)
    expect(result.some(({ slug }) => slug === 'show-1')).toBe(true)
    expect(result.at(-1)?.slug).toBe('show-100')
    expect(requests).toEqual(['/api/shows?limit=100&offset=0', '/api/shows?limit=100&offset=100'])
  })
})

describe('show episodes', () => {
  it('returns every page in show order', async () => {
    const { load, requests } = fixture()

    expect(await Effect.runPromise(load)).toEqual(episodes)
    expect(requests).toEqual([
      '/api/shows/radio/episodes?limit=50&offset=0',
      '/api/shows/radio/episodes?limit=50&offset=50',
      '/api/shows/radio/episodes?limit=50&offset=100',
    ])
  })

  it('continues past an empty page when the server advances the offset', async () => {
    const { load, requests } = fixture('empty')

    expect(await Effect.runPromise(load)).toEqual([...episodes.slice(0, 50), episodes[100]])
    expect(requests).toEqual([
      '/api/shows/radio/episodes?limit=50&offset=0',
      '/api/shows/radio/episodes?limit=50&offset=50',
      '/api/shows/radio/episodes?limit=50&offset=100',
    ])
  })

  it.each(['unavailable', 'stalled'] as const)(
    'fails without returning a partial list if the next page is %s',
    async (secondPage) => {
      const { load, requests } = fixture(secondPage)

      expect(Exit.isFailure(await Effect.runPromiseExit(load))).toBe(true)
      expect(requests).toHaveLength(2)
    },
  )
})
