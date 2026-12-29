import type { GetAllShowsResponse, GetShowEpisodesResponse } from '@gbfm/api/shows'
import { Effect, type Redacted } from 'effect'

import { getShowsApiClient, signedInApi, type ShowsApiClient } from '@/api/client'

import { everyPage } from './pagination'
import { publishedOnly } from './publicContent'

export type Show = (typeof GetAllShowsResponse.Type)['data'][number]

export type ShowEpisode = (typeof GetShowEpisodesResponse.Type)['data'][number]

const showPageSize = 100

const loadShows = (client: Pick<ShowsApiClient, 'getAllShows'>) =>
  everyPage((offset) => client.getAllShows({ query: { limit: showPageSize, offset } }))

export const getShowsWithClient = (client: Pick<ShowsApiClient, 'getAllShows'>) =>
  loadShows(client).pipe(Effect.map(publishedOnly))

export const getShows = getShowsApiClient.pipe(Effect.flatMap(getShowsWithClient))

const episodePageSize = 50

export const getShowEpisodesWithClient = (
  client: Pick<ShowsApiClient, 'getShowEpisodes'>,
  slug: string,
) =>
  everyPage((offset) =>
    client.getShowEpisodes({
      params: { slug },
      query: { limit: episodePageSize, offset },
    }),
  )

export const getShowEpisodes = (slug: string) =>
  getShowsApiClient.pipe(
    Effect.flatMap((shows) => getShowEpisodesWithClient(shows, slug)),
    Effect.map(publishedOnly),
  )

export const getVisibleShowsWithClient = (client: Pick<ShowsApiClient, 'getAllShows'>) =>
  loadShows(client)

export const getVisibleShows = Effect.fn('Shows.getVisible')((sessionToken: Redacted.Redacted) =>
  signedInApi('shows', sessionToken).pipe(Effect.flatMap(getVisibleShowsWithClient)),
)

export const getVisibleShowEpisodes = Effect.fn('Shows.getVisibleEpisodes')(
  (slug: string, sessionToken: Redacted.Redacted) =>
    signedInApi('shows', sessionToken).pipe(
      Effect.flatMap((shows) => getShowEpisodesWithClient(shows, slug)),
    ),
)

export const getVisibleShow = Effect.fn('Shows.getVisibleDetail')(
  (slug: string, sessionToken: Redacted.Redacted) =>
    signedInApi('shows', sessionToken).pipe(
      Effect.flatMap((shows) => shows.getShowBySlug({ params: { slug } })),
    ),
)
