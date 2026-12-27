import { Api } from '@gbfm/api/api'
import { Effect, type Redacted } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { env } from '@/env'

import { getHttpClient } from './client'

export const loadAudioDetail = Effect.fn('AudioReader.loadDetail')(function* (
  connection: {
    readonly httpClient: HttpClient.HttpClient
    readonly baseUrl: string
    readonly sessionToken: Redacted.Redacted | null
  },
  type: 'mix' | 'track' | 'misc',
  slug: string,
) {
  const httpClient = connection.sessionToken
    ? HttpClient.mapRequest(
        connection.httpClient,
        HttpClientRequest.bearerToken(connection.sessionToken),
      )
    : connection.httpClient

  const audio = yield* HttpApiClient.group(Api, {
    group: 'audio',
    baseUrl: connection.baseUrl,
    httpClient,
  })

  return yield* audio.getAudioBySlug({ params: { type, slug } })
})

export const readAudioDetail = Effect.fn('AudioReader.readDetail')(
  (type: 'mix' | 'track' | 'misc', slug: string, sessionToken: Redacted.Redacted | null) =>
    getHttpClient.pipe(
      Effect.flatMap((httpClient) =>
        loadAudioDetail({ httpClient, baseUrl: env.EXPO_PUBLIC_API_URL, sessionToken }, type, slug),
      ),
    ),
)
