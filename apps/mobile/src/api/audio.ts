import { Api } from '@gbfm/api/api'
import { Data, Effect, Option, Stream, type Redacted } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { getAudioApiClient, getHttpClient, type AudioApiClient } from '@/api/client'
import { env } from '@/env'

import { publishedOnly } from './publicContent'

export const getFeaturedMix = Effect.gen(function* () {
  const audio = yield* getAudioApiClient

  const result = yield* audio.getAudioByType({
    params: { type: 'mix' },
    query: { limit: 10, offset: 0 },
  })

  return publishedOnly(result.data)[0] ?? null
})

export const getVisibleFeaturedMix = Effect.fn('Audio.getVisibleFeaturedMix')(function* (
  sessionToken: Redacted.Redacted,
) {
  const httpClient = yield* getHttpClient

  const audio = yield* HttpApiClient.group(Api, {
    group: 'audio',
    baseUrl: env.EXPO_PUBLIC_API_URL,
    httpClient: HttpClient.mapRequest(httpClient, HttpClientRequest.bearerToken(sessionToken)),
  })

  const result = yield* audio.getAudioByType({
    params: { type: 'mix' },
    query: { limit: 1, offset: 0 },
  })

  return result.data[0] ?? null
})

class IncompleteMixes extends Data.TaggedError('IncompleteMixes')<{ readonly offset: number }> {}

export const loadDraftMixes = Effect.fn('Audio.loadDraftMixes')(
  (audio: Pick<AudioApiClient, 'getAudioByType'>) =>
    Stream.paginate(0, (offset) =>
      Effect.gen(function* () {
        const { data, pagination } = yield* audio.getAudioByType({
          params: { type: 'mix' },
          query: { limit: 100, offset },
        })

        if (!pagination.hasMore) {
          const page: readonly [typeof data, Option.Option<number>] = [data, Option.none()]

          return page
        }

        if (data.length === 0 || offset + data.length >= 10_000)
          return yield* new IncompleteMixes({ offset })

        const page: readonly [typeof data, Option.Option<number>] = [
          data,
          Option.some(offset + data.length),
        ]

        return page
      }),
    ).pipe(
      Stream.runCollect,
      Effect.map((items) => items.filter((mix) => mix.draft)),
    ),
)

export const getVisibleDraftMixes = Effect.fn('Audio.getVisibleDraftMixes')(function* (
  sessionToken: Redacted.Redacted,
) {
  const httpClient = yield* getHttpClient

  const audio = yield* HttpApiClient.group(Api, {
    group: 'audio',
    baseUrl: env.EXPO_PUBLIC_API_URL,
    httpClient: HttpClient.mapRequest(httpClient, HttpClientRequest.bearerToken(sessionToken)),
  })

  return yield* loadDraftMixes(audio)
})
