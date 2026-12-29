import type { SearchResults, SearchResultItem } from '@gbfm/api/search'
import { Effect } from 'effect'

import { publicApi, type GroupClient } from '@/api/client'
import type { Tweet } from '@/api/tweets'

import { everyPage } from './pagination'
import { publishedOnly } from './publicContent'

export type SearchHit = SearchResultItem

export type GroupedResults = {
  readonly mixes: ReadonlyArray<SearchHit>
  readonly shows: ReadonlyArray<SearchHit>
  readonly editorials: ReadonlyArray<SearchHit>
  readonly tweets: ReadonlyArray<Tweet>
}

export const groupResults = (
  content: SearchResults,
  tweets: ReadonlyArray<Tweet>,
): GroupedResults => ({
  mixes: content.audio.filter((hit) => hit.type === 'mix'),
  shows: content.shows,
  editorials: content.posts.filter((hit) => hit.type === 'post'),
  tweets: publishedOnly(tweets),
})

export const searchWithClients = Effect.fn('Search.everything')(function* (
  clients: {
    readonly search: Pick<GroupClient<'search'>, 'searchContent'>
    readonly post: Pick<GroupClient<'post'>, 'searchMicroPosts'>
  },
  q: string,
) {
  const [content, tweets] = yield* Effect.all(
    [
      clients.search.searchContent({ query: { q, limit: 50 } }),
      everyPage((offset) => clients.post.searchMicroPosts({ query: { q, limit: 20, offset } })),
    ],
    { concurrency: 2 },
  )

  return groupResults(content, tweets)
})

export const searchEverything = (query: string) =>
  Effect.all({ search: publicApi.search, post: publicApi.post }).pipe(
    Effect.flatMap((clients) => searchWithClients(clients, query)),
  )
