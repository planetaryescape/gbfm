import type { PostId } from '@gbfm/core/editorial-mcp'
import type { UserId } from '@gbfm/core/identity'
import { Effect, type Schema } from 'effect'

import type { DatabaseClient } from '@/db/layer'

import { EditorialToolError } from '../contracts'
import { replayEditorialReceipt } from '../editorial-music/save'
import { loadEditorialSnapshot } from '../editorial-music/snapshot'
import { notFound } from '../model'

export type AuthoringTarget = 'published-editorial' | 'editorial' | 'micro'

export const loadOwnedAuthoringPost = Effect.fn('EditorialAuthoring.loadOwnedPost')(function* (
  db: DatabaseClient,
  postId: PostId,
  actorId: UserId,
  target: AuthoringTarget,
) {
  const post = yield* loadEditorialSnapshot(db, postId)
  const owned = post.creators?.some((creator) => creator.id === actorId) === true

  if (!owned) return yield* notFound()

  if (target === 'micro') {
    if (post.type !== 'micro') return yield* notFound()

    return post
  }

  if (post.type === 'micro') return yield* notFound()

  if (target === 'published-editorial' && post.draft) return yield* notFound()

  return post
})

export const authoringConflict = () =>
  new EditorialToolError({
    code: 'conflict',
    message: 'Post changed or requestId was reused. Read the post before retrying.',
  })

export const authoringExpired = () =>
  new EditorialToolError({
    code: 'expired',
    message:
      'The 24-hour retry window expired. Read the current post and use a new requestId for a new edit.',
  })

export const replayAuthoringOperation = <A extends { readonly post: { readonly postId: PostId } }>(
  db: DatabaseClient,
  actorId: UserId,
  key: { readonly id: string; readonly inputHash: string },
  resultSchema: Schema.Codec<A, unknown>,
  authorize: Effect.Effect<unknown, EditorialToolError>,
  target: AuthoringTarget,
) =>
  replayEditorialReceipt({
    db,
    actorId,
    key,
    resultSchema,
    authorize,
    load: (database, postId, actor) => loadOwnedAuthoringPost(database, postId, actor, target),
    expired: authoringExpired,
  })
