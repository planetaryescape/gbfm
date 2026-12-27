import { Api } from '@gbfm/api/api'
import type { SearchResultItem } from '@gbfm/api/search'
import { Effect } from 'effect'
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
