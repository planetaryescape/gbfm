import { ShowPageResponse } from '@gbfm/api/shows'
import { Effect, type Redacted } from 'effect'

import { getShowsApiClient } from './client'
import { getVisibleShow } from './shows'

export const ShowDetailSchema = ShowPageResponse.cases.Ready.fields.show

export type ShowDetail = typeof ShowDetailSchema.Type

export type ShowSummary = Omit<ShowDetail, 'compiledContent' | 'richContent'> &
  Partial<Pick<ShowDetail, 'richContent'>>

export const getShowDetail = (slug: string) =>
  getShowsApiClient.pipe(
    Effect.flatMap((shows) => shows.getShowBySlug({ params: { slug } })),
    Effect.map((show): ShowDetail | null => (show.draft ? null : show)),
    Effect.catchTag('NotFound', () => Effect.succeed(null)),
  )

export const getVisibleShowDetail = Effect.fn('Shows.getVisibleShowDetail')(
  (slug: string, sessionToken: Redacted.Redacted) =>
    getVisibleShow(slug, sessionToken).pipe(
      Effect.map((show): ShowDetail | null => show),
      Effect.catchTag('NotFound', () => Effect.succeed(null)),
    ),
)
