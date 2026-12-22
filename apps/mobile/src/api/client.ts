import { Api } from '@gbfm/api/api'
import { Data, Effect, ManagedRuntime } from 'effect'
import { FetchHttpClient, HttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { env } from '@/env'

class HttpClientUnavailable extends Data.TaggedError('HttpClientUnavailable')<{
  readonly cause: unknown
}> {}

const httpRuntime = ManagedRuntime.make(FetchHttpClient.layer)

const getHttpClient = Effect.tryPromise({
  try: () => httpRuntime.runPromise(HttpClient.HttpClient),
  catch: (cause) => new HttpClientUnavailable({ cause }),
})

const buildClient = (httpClient: HttpClient.HttpClient) =>
  HttpApiClient.make(Api, { baseUrl: env.EXPO_PUBLIC_API_URL }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  )

const buildGroupClient = <Group extends 'audio' | 'shows' | 'post'>(
  group: Group,
  httpClient: HttpClient.HttpClient,
) =>
  HttpApiClient.group(Api, {
    group,
    baseUrl: env.EXPO_PUBLIC_API_URL,
    httpClient,
  })

export type ApiClient = Effect.Success<ReturnType<typeof buildClient>>

export type AudioApiClient = Effect.Success<ReturnType<typeof buildGroupClient<'audio'>>>

export type ShowsApiClient = Effect.Success<ReturnType<typeof buildGroupClient<'shows'>>>

export type PostApiClient = Effect.Success<ReturnType<typeof buildGroupClient<'post'>>>

let client: ApiClient | undefined

let audioClient: AudioApiClient | undefined

let showsClient: ShowsApiClient | undefined

let postClient: PostApiClient | undefined

export const getApiClient = Effect.gen(function* () {
  if (client) return client
  client = yield* Effect.flatMap(getHttpClient, buildClient)

  return client
})

export const getAudioApiClient = Effect.gen(function* () {
  if (audioClient) return audioClient
  audioClient = yield* Effect.flatMap(getHttpClient, (http) => buildGroupClient('audio', http))

  return audioClient
})

export const getShowsApiClient = Effect.gen(function* () {
  if (showsClient) return showsClient
  showsClient = yield* Effect.flatMap(getHttpClient, (http) => buildGroupClient('shows', http))

  return showsClient
})

export const getPostApiClient = Effect.gen(function* () {
  if (postClient) return postClient
  postClient = yield* Effect.flatMap(getHttpClient, (http) => buildGroupClient('post', http))

  return postClient
})

export { getHttpClient }
