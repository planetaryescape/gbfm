import { Effect, Exit, Redacted } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { expect, test } from 'vitest'

import { loadAudioDetail } from './audioReader'

test('audio detail supplies the session only when present and respects a denied draft', async () => {
  const requests: Array<string | undefined> = []

  const httpClient = HttpClient.make((request) => {
    requests.push(request.headers.authorization)

    const response =
      request.headers.authorization === 'Bearer fixture-session'
        ? Response.json({
            id: 'mix-id',
            title: 'Draft mix',
            description: null,
            thumbnailUrl: null,
            slug: 'draft-mix',
            content: '',
            draft: true,
            tags: null,
            type: 'mix',
            url: 'https://fixture.test/audio',
            showId: null,
            episodeNumber: null,
            playCount: 0,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
            compiledContent: '',
            richContent: { version: 1, blocks: [] },
          })
        : new Response(null, { status: 404 })

    return Effect.succeed(HttpClientResponse.fromWeb(request, response))
  })

  const connection = { httpClient, baseUrl: 'https://fixture.test' }

  const anonymous = await Effect.runPromiseExit(
    loadAudioDetail({ ...connection, sessionToken: null }, 'mix', 'draft-mix'),
  )

  const authorized = await Effect.runPromise(
    loadAudioDetail(
      { ...connection, sessionToken: Redacted.make('fixture-session') },
      'mix',
      'draft-mix',
    ),
  )

  expect(Exit.isFailure(anonymous)).toBe(true)
  expect(authorized.draft).toBe(true)
  expect(requests).toEqual([undefined, 'Bearer fixture-session'])
})
