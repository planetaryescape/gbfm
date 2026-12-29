import { Api } from '@gbfm/api/api'
import type { SearchResultItem } from '@gbfm/api/search'
import { Deferred, Effect, Fiber } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { expect, test } from 'vitest'

import { searchWithClients } from './search'

const hit = (slug: string, type: string): SearchResultItem => ({
  id: slug,
  slug,
  type,
  title: slug,
  thumbnailUrl: null,
  description: null,
})

const tweet = (slug: string, draft: boolean) => ({
  id: slug,
  slug,
  draft,
  type: 'micro',
  title: null,
  description: null,
  thumbnailUrl: null,
  content: slug,
  compiledContent: '',
  tags: [],
  musicEntityType: null,
  musicEntityId: null,
  parentPostId: null,
  rootPostId: null,
  depth: 0,
  quotedPostId: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

const search = (tweetStatus = 200) => {
  const httpClient = HttpClient.make((request, url) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        url.pathname === '/api/search'
          ? Response.json({
              shows: [hit('radio', 'show')],
              audio: [hit('mix-one', 'mix'), hit('loose-track', 'track')],
              posts: [hit('essay', 'post'), hit('short', 'micro')],
            })
          : tweetStatus === 200
            ? Response.json({
                data: [tweet('short', false), tweet('unfinished', true)],
                pagination: { total: 2, limit: 20, offset: 0, hasMore: false },
              })
            : new Response(null, { status: tweetStatus }),
      ),
    ),
  )

  return HttpApiClient.make(Api, { baseUrl: 'https://api.example' }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.flatMap((clients) => searchWithClients(clients, 'ambient')),
  )
}

test('each result lands in the one group whose page can open it', async () => {
  const results = await Effect.runPromise(search())

  expect(results.mixes.map(({ slug }) => slug)).toEqual(['mix-one'])
  expect(results.shows.map(({ slug }) => slug)).toEqual(['radio'])
  expect(results.editorials.map(({ slug }) => slug)).toEqual(['essay'])
  expect(results.tweets.map(({ slug }) => slug)).toEqual(['short'])
})

test('a failed tweet search is an error, not an empty group', async () => {
  expect(await Effect.runPromise(Effect.isFailure(search(500)))).toBe(true)
})

const pagedSearch = () => {
  const requests: Array<string> = []

  const httpClient = HttpClient.make((request, url) => {
    requests.push(`${url.pathname}${url.search}`)

    if (url.pathname === '/api/search')
      return Effect.succeed(
        HttpClientResponse.fromWeb(request, Response.json({ shows: [], audio: [], posts: [] })),
      )

    const offset = Number(url.searchParams.get('offset'))
    const limit = Number(url.searchParams.get('limit'))

    const page =
      offset === 0
        ? {
            data: [tweet('first', false), tweet('first-draft', true)],
            pagination: { total: 4, limit, offset, hasMore: true },
          }
        : {
            data: [tweet('second', false), tweet('second-draft', true)],
            pagination: { total: 4, limit, offset, hasMore: false },
          }

    return Effect.succeed(HttpClientResponse.fromWeb(request, Response.json(page)))
  })

  const load = HttpApiClient.make(Api, { baseUrl: 'https://api.example' }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
    Effect.flatMap((clients) => searchWithClients(clients, 'ambient')),
  )

  return { load, requests }
}

test('reads every tweet search page using server pagination metadata and filters drafts', async () => {
  const { load, requests } = pagedSearch()
  const results = await Effect.runPromise(load)

  expect(results.tweets.map(({ slug }) => slug)).toEqual(['first', 'second'])

  const tweetRequests = requests.flatMap((request) =>
    request.startsWith('/api/content/posts/micro/search')
      ? [new URL(request, 'https://api.example')]
      : [],
  )

  expect(tweetRequests.map((url) => url.searchParams.get('offset'))).toEqual(['0', '20'])
  expect(tweetRequests.map((url) => url.searchParams.get('limit'))).toEqual(['20', '20'])
})

test('interrupting a paged tweet search aborts the page request in flight', async () => {
  const aborted = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const secondPageStarted = yield* Deferred.make<AbortSignal>()

        const httpClient = HttpClient.make((request, url, signal) => {
          if (url.pathname === '/api/search')
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({ shows: [], audio: [], posts: [] }),
              ),
            )

          const offset = Number(url.searchParams.get('offset'))
          const limit = Number(url.searchParams.get('limit'))

          if (offset === 0)
            return Effect.succeed(
              HttpClientResponse.fromWeb(
                request,
                Response.json({
                  data: [tweet('first', false)],
                  pagination: { total: 2, limit, offset, hasMore: true },
                }),
              ),
            )

          Deferred.doneUnsafe(secondPageStarted, Effect.succeed(signal))

          return Effect.never
        })

        const searchPage = HttpApiClient.make(Api, { baseUrl: 'https://api.example' }).pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.flatMap((clients) => searchWithClients(clients, 'ambient')),
        )

        const fiber = yield* searchPage.pipe(Effect.forkScoped)

        const pageSignal = yield* Deferred.await(secondPageStarted)
        yield* Fiber.interrupt(fiber)

        return pageSignal.aborted
      }),
    ),
  )

  expect(aborted).toBe(true)
})
