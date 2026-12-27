import type {
  GetMicroPostListResponse,
  MicroPostScreenMusic,
  MicroPostScreenPost,
} from '@gbfm/api/post'
import { Effect } from 'effect'

import { getPostApiClient } from '@/api/client'

export type Tweet = (typeof GetMicroPostListResponse.Type)['data'][number]

export type TweetScreenPost = MicroPostScreenPost

export type TweetMusic = MicroPostScreenMusic

export const TWEETS_PAGE_SIZE = 30

export const getTweetsPage = (offset: number) =>
  Effect.gen(function* () {
    const post = yield* getPostApiClient

    const result = yield* post.getMicroPosts({
      query: { limit: TWEETS_PAGE_SIZE, offset },
    })

    return { tweets: result.data, hasMore: result.pagination.hasMore }
  })

export const getTweetScreen = (slug: string, part?: 'main') =>
  Effect.gen(function* () {
    const post = yield* getPostApiClient

    return yield* post.getMicroPostScreen({ params: { slug }, query: { part } })
  })

export const getRepliesPage = Effect.fn('Tweets.getRepliesPage')(function* (
  slug: string,
  offset: number,
) {
  const post = yield* getPostApiClient

  const result = yield* post.getMicroPostReplies({
    params: { parentSlug: slug },
    query: { limit: 100, offset },
  })

  return {
    items: result.data,
    nextOffset: result.pagination.hasMore ? offset + result.data.length : null,
  }
})

export const getTweetTags = Effect.gen(function* () {
  const post = yield* getPostApiClient

  return yield* post.getMicroTags()
})
