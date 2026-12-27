import { Api } from '@gbfm/api/api'
import type { GetAllShowsResponse, GetShowEpisodesResponse } from '@gbfm/api/shows'
import { Data, Effect, Option, Stream, type Redacted } from 'effect'
import { HttpClient, HttpClientRequest } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { getHttpClient, getShowsApiClient, type ShowsApiClient } from '@/api/client'
import { env } from '@/env'

import { publishedOnly } from './publicContent'

export type Show = (typeof GetAllShowsResponse.Type)['data'][number]

export type ShowEpisode = (typeof GetShowEpisodesResponse.Type)['data'][number]

export const getShows = Effect.gen(function* () {
  const shows = yield* getShowsApiClient
  const result = yield* shows.getAllShows({ query: { limit: 10, offset: 0 } })

  return publishedOnly(result.data)
})

const episodePageSize = 50

class IncompleteShowEpisodes extends Data.TaggedError('IncompleteShowEpisodes')<{
  readonly offset: number
}> {}

export const getShowEpisodesWithClient = (
  client: Pick<ShowsApiClient, 'getShowEpisodes'>,
  slug: string,
) =>
  Stream.paginate(0, (offset) =>
    Effect.gen(function* () {
      const { data, pagination } = yield* client.getShowEpisodes({
        params: { slug },
        query: { limit: episodePageSize, offset },
      })

      if (!pagination.hasMore) return [data, Option.none()] as const

      if (data.length === 0) return yield* new IncompleteShowEpisodes({ offset })

      return [data, Option.some(offset + data.length)] as const
    }),
  ).pipe(Stream.runCollect)

export const getShowEpisodes = (slug: string) =>
  getShowsApiClient.pipe(
    Effect.flatMap((shows) => getShowEpisodesWithClient(shows, slug)),
    Effect.map(publishedOnly),
  )

const visibleShowsClient = Effect.fn('Shows.visibleClient')((sessionToken: Redacted.Redacted) =>
  getHttpClient.pipe(
    Effect.flatMap((httpClient) =>
      HttpApiClient.group(Api, {
        group: 'shows',
        baseUrl: env.EXPO_PUBLIC_API_URL,
        httpClient: HttpClient.mapRequest(httpClient, HttpClientRequest.bearerToken(sessionToken)),
      }),
    ),
  ),
)

export const getVisibleShows = Effect.fn('Shows.getVisible')((sessionToken: Redacted.Redacted) =>
  visibleShowsClient(sessionToken).pipe(
    Effect.flatMap((shows) => shows.getAllShows({ query: { limit: 10, offset: 0 } })),
    Effect.map((result) => result.data),
  ),
)

export const getVisibleShowEpisodes = Effect.fn('Shows.getVisibleEpisodes')(
  (slug: string, sessionToken: Redacted.Redacted) =>
    visibleShowsClient(sessionToken).pipe(
      Effect.flatMap((shows) => getShowEpisodesWithClient(shows, slug)),
    ),
)

export const getVisibleShow = Effect.fn('Shows.getVisibleDetail')(
  (slug: string, sessionToken: Redacted.Redacted) =>
    visibleShowsClient(sessionToken).pipe(
      Effect.flatMap((shows) => shows.getShowBySlug({ params: { slug } })),
    ),
)
