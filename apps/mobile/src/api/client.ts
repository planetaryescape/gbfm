import { Api } from '@gbfm/api/api'
import { Data, Effect, ManagedRuntime, type Redacted } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientRequest } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { env } from '@/env'

class HttpClientUnavailable extends Data.TaggedError('HttpClientUnavailable')<{
  readonly cause: unknown
}> {}

const httpRuntime = ManagedRuntime.make(FetchHttpClient.layer)

export const getHttpClient = Effect.tryPromise({
  try: () => httpRuntime.runPromise(HttpClient.HttpClient),
  catch: (cause) => new HttpClientUnavailable({ cause }),
})

const buildClient = (httpClient: HttpClient.HttpClient) =>
  HttpApiClient.make(Api, { baseUrl: env.EXPO_PUBLIC_API_URL }).pipe(
    Effect.provideService(HttpClient.HttpClient, httpClient),
  )

export type ApiGroup =
  | 'audio'
  | 'shows'
  | 'post'
  | 'navigation'
  | 'search'
  | 'favorites'
  | 'listening'
  | 'music'
  | 'music-reminders'
  | 'profile'
  | 'user'
  | 'email'

const buildGroupClient = <Group extends ApiGroup>(
  group: Group,
  httpClient: HttpClient.HttpClient,
) =>
  HttpApiClient.group(Api, {
    group,
    baseUrl: env.EXPO_PUBLIC_API_URL,
    httpClient,
  })

export type ApiClient = Effect.Success<ReturnType<typeof buildClient>>

export type GroupClient<Group extends ApiGroup> = Effect.Success<
  ReturnType<typeof buildGroupClient<Group>>
>

export type AudioApiClient = GroupClient<'audio'>

export type ShowsApiClient = GroupClient<'shows'>

export type PostApiClient = GroupClient<'post'>

let client: ApiClient | undefined

export const getApiClient = Effect.gen(function* () {
  if (client) return client
  client = yield* Effect.flatMap(getHttpClient, buildClient)

  return client
})

const publicGroup = <Group extends ApiGroup>(group: Group) => {
  let cached: GroupClient<Group> | undefined

  return Effect.gen(function* () {
    if (cached) return cached
    cached = yield* Effect.flatMap(getHttpClient, (http) => buildGroupClient(group, http))

    return cached
  })
}

/** One client per group for requests that need no account. Built once, then reused. */
export const publicApi = {
  audio: publicGroup('audio'),
  shows: publicGroup('shows'),
  post: publicGroup('post'),
  navigation: publicGroup('navigation'),
  search: publicGroup('search'),
  listening: publicGroup('listening'),
  music: publicGroup('music'),
  profile: publicGroup('profile'),
  user: publicGroup('user'),
}

/** A client for one group that sends the listener's session. Never cache its results on disk. */
export const signedInApi = <Group extends ApiGroup>(
  group: Group,
  sessionToken: Redacted.Redacted,
) =>
  Effect.flatMap(getHttpClient, (httpClient) =>
    buildGroupClient(
      group,
      HttpClient.mapRequest(httpClient, HttpClientRequest.bearerToken(sessionToken)),
    ),
  )

export const getAudioApiClient = publicApi.audio

export const getShowsApiClient = publicApi.shows

export const getPostApiClient = publicApi.post
