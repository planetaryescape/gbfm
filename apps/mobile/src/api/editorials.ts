import { CompiledEditorialPostResponse, type GetEditorialSummariesResponse } from '@gbfm/api/post'
import { Effect } from 'effect'

import { getPostApiClient } from '@/api/client'
import { readEditorial } from '@/api/editorialReader'
import { readCachedSync, writeCachedSync } from '@/store/diskCache'

export type EditorialSummary = (typeof GetEditorialSummariesResponse.Type)['data'][number]

export const editorialPostCacheKey = (slug: string) => `editorial-post-v1-${slug}`

export const getEditorialSummaries = Effect.gen(function* () {
  const post = yield* getPostApiClient
  const result = yield* post.getEditorialSummaries({ query: { limit: 10, offset: 0 } })

  return result.data
})

const prefetchedSlugs = new Set<string>()

export const prefetchEditorial = (slug: string): void => {
  if (!slug || prefetchedSlugs.has(slug)) return
  prefetchedSlugs.add(slug)

  if (readCachedSync(editorialPostCacheKey(slug), CompiledEditorialPostResponse) !== null) return

  void Effect.runPromise(
    readEditorial(slug).pipe(
      Effect.tap((post) =>
        Effect.sync(() => {
          writeCachedSync(editorialPostCacheKey(slug), CompiledEditorialPostResponse, post)
        }),
      ),
      Effect.ignore,
    ),
  )
}
