import { Api } from '@gbfm/api/api'
import { EditorialPostSummary } from '@gbfm/api/post'
import { Effect, Exit } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { expect, test } from 'vitest'

import { loadEditorialsFrom } from './editorialList'

const summary = (id: string, draft = false) =>
  EditorialPostSummary.make({
    id,
    slug: id,
    title: id,
    description: null,
    thumbnailUrl: null,
    creators: [],
    tags: [],
    draft,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  })

test('editorial discovery reads later pages in order and excludes private drafts before caching', async () => {
  const pages = new Map([
    [0, [summary('first'), summary('private', true)]],
    [100, []],
    [200, [summary('last')]],
  ])

  const httpClient = HttpClient.make((request, url) => {
    const offset = Number(url.searchParams.get('offset'))

    return Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        Response.json({
          data: pages.get(offset) ?? [],
          pagination: { total: 201, limit: 100, offset, hasMore: offset < 200 },
        }),
      ),
    )
  })

  const result = await Effect.runPromise(
    HttpApiClient.make(Api, { baseUrl: 'https://example.test' }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.flatMap((client) => loadEditorialsFrom(client.post)),
    ),
  )

  expect(result.map(({ id }) => id)).toEqual(['first', 'last'])
})

test('a failed later page does not replace the cache with an incomplete editorial list', async () => {
  const httpClient = HttpClient.make((request, url) =>
    Effect.succeed(
      HttpClientResponse.fromWeb(
        request,
        url.searchParams.get('offset') === '0'
          ? Response.json({
              data: [summary('first')],
              pagination: { total: 101, limit: 100, offset: 0, hasMore: true },
            })
          : new Response(null, { status: 500 }),
      ),
    ),
  )

  expect(
    Exit.isFailure(
      await Effect.runPromiseExit(
        HttpApiClient.make(Api, { baseUrl: 'https://example.test' }).pipe(
          Effect.provideService(HttpClient.HttpClient, httpClient),
          Effect.flatMap((client) => loadEditorialsFrom(client.post)),
        ),
      ),
    ),
  ).toBe(true)
})
