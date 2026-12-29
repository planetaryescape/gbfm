import { Api } from '@gbfm/api/api'
import type { AudioResponse } from '@gbfm/api/audio'
import { Effect, Exit } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { expect, test } from 'vitest'

import { loadDraftMixes } from './audio'

const mixes = Array.from({ length: 101 }, (_, index): typeof AudioResponse.Type => ({
  id: `mix-${index}`,
  title: `Mix ${index}`,
  description: null,
  thumbnailUrl: null,
  slug: `mix-${index}`,
  content: '',
  draft: index === 0 || index === 100,
  tags: null,
  type: 'mix',
  url: 'https://example.test/audio',
  showId: null,
  episodeNumber: null,
  playCount: 0,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
}))

test('draft discovery includes later pages and rejects an incomplete response', async () => {
  const load = (emptySecondPage: boolean) => {
    const httpClient = HttpClient.make((request, url) => {
      const offset = Number(url.searchParams.get('offset'))
      const data = emptySecondPage && offset > 0 ? [] : mixes.slice(offset, offset + 100)

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({
            data,
            pagination: {
              total: mixes.length,
              limit: 100,
              offset,
              hasMore: offset === 0 || emptySecondPage,
            },
          }),
        ),
      )
    })

    return HttpApiClient.make(Api, { baseUrl: 'https://example.test' }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.flatMap((client) => loadDraftMixes(client.audio)),
    )
  }

  expect((await Effect.runPromise(load(false))).map((mix) => mix.id)).toEqual(['mix-0', 'mix-100'])
  expect(Exit.isFailure(await Effect.runPromiseExit(load(true)))).toBe(true)
})
