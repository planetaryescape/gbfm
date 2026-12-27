import { Effect } from 'effect'

import type { Session } from '@/store/useSession'
import { tweetSnippet } from '@/tweets/tweetText'

import { signedInApi, type GroupClient } from './client'

export const loadTweetDraftsWith = Effect.fn('TweetDrafts.load')(function* (
  client: Pick<GroupClient<'post'>, 'getPostsForEdit'>,
  identity: string,
  offset: number,
) {
  const result = yield* client.getPostsForEdit({
    query: { type: 'micro', status: 'draft', limit: 30, offset },
  })

  return {
    items: result.data
      .filter(
        (post) =>
          post.type === 'micro' &&
          post.draft &&
          post.creators?.some((creator) => creator.id === identity),
      )
      .map((post) => ({
        id: post.id,
        slug: post.slug,
        title: tweetSnippet(post) || 'Untitled draft',
      })),
    nextOffset: result.pagination.hasMore ? offset + result.data.length : null,
  }
})

export const loadTweetDrafts = (session: Session, offset: number) =>
  signedInApi('post', session.token).pipe(
    Effect.flatMap((client) => loadTweetDraftsWith(client, session.identity, offset)),
  )
