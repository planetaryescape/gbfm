import { Api } from '@gbfm/api/api'
import { Effect, Exit, Predicate, Schema } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'
import { expect, test } from 'vitest'

import { changeFollowing } from './showFollowing'

const showId = '6f1c2a54-3b0e-4d7a-9a51-2f0c8d4e7b19'

const requestId = '08d8b15f-c772-4ba7-b355-83f969e42873'

const change = async (subscribed: boolean, following: boolean, savedAs = following) => {
  const writes: Array<readonly [string, number]> = []

  const httpClient = HttpClient.make((request) =>
    Effect.gen(function* () {
      if (request.method === 'GET')
        return HttpClientResponse.fromWeb(
          request,
          Response.json({ revision: 17, favorited: false, subscribed }),
        )

      const payload = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.Struct({ expectedRevision: Schema.Number })),
      )(
        Predicate.isTagged(request.body, 'Uint8Array')
          ? new TextDecoder().decode(request.body.body)
          : '',
      ).pipe(Effect.orDie)

      writes.push([
        request.url.endsWith('/unsubscribe') ? 'unfollow' : 'follow',
        payload.expectedRevision,
      ])

      return HttpClientResponse.fromWeb(
        request,
        Response.json({
          requestId,
          operationId: 'b'.repeat(64),
          targetKind: 'show',
          targetId: showId,
          desiredState: savedAs,
          revision: 18,
          notifications: 'not_sent',
        }),
      )
    }),
  )

  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const favorites = yield* HttpApiClient.group(Api, {
        group: 'favorites',
        httpClient,
        baseUrl: 'https://fixture.test',
      })

      const shows = yield* HttpApiClient.group(Api, {
        group: 'shows',
        httpClient,
        baseUrl: 'https://fixture.test',
      })

      return yield* changeFollowing({ favorites, shows }, { showId, following, requestId })
    }),
  )

  return { writes, saved: Exit.isSuccess(exit) ? exit.value : 'failed' }
}

test('follows and unfollows against the revision it just read', async () => {
  expect(await change(false, true)).toEqual({ writes: [['follow', 17]], saved: true })
  expect(await change(true, false)).toEqual({ writes: [['unfollow', 17]], saved: false })
})

test('a repeated request after a lost response writes nothing', async () => {
  expect(await change(true, true)).toEqual({ writes: [], saved: true })
})

test('a response for another state is not reported as saved', async () => {
  expect(await change(false, true, false)).toEqual({ writes: [['follow', 17]], saved: 'failed' })
})
