import { Effect } from 'effect'

import { publicApi, type PostApiClient } from './client'
import type { EditorialSummary } from './editorials'

type Summaries = ReturnType<PostApiClient['getEditorialSummaries']>

export const loadEditorialsFrom = (
  post: Pick<PostApiClient, 'getEditorialSummaries'>,
  offset = 0,
): Effect.Effect<ReadonlyArray<EditorialSummary>, Effect.Error<Summaries>> =>
  post.getEditorialSummaries({ query: { limit: 100, offset } }).pipe(
    Effect.flatMap(({ data, pagination }) =>
      pagination.hasMore
        ? loadEditorialsFrom(post, pagination.offset + pagination.limit).pipe(
            Effect.map((later) => [...data, ...later]),
          )
        : Effect.succeed(data),
    ),
    Effect.map((posts) => posts.filter((post) => post.draft !== true)),
  )

export const getEditorials = publicApi.post.pipe(Effect.flatMap((post) => loadEditorialsFrom(post)))
