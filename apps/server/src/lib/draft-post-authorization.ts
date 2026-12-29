import { and, eq, exists, inArray, or } from 'drizzle-orm'
import { Effect } from 'effect'

import { user } from '@/db/auth.schema'
import { postIdsForCreator } from '@/db/creator-membership'
import { Database, type DatabaseClient } from '@/db/layer'
import { postViewerGrants } from '@/db/post-viewer-grant.schema'
import { postsTable } from '@/db/post.schema'
import { DatabaseError } from '@/errors'

export const draftPostReader = (
  db: DatabaseClient,
  userId: string,
  adminAccess: 'allowed' | 'requires-authorship-or-grant' = 'allowed',
) => {
  const active = and(eq(user.id, userId), eq(user.banned, false))

  return and(
    eq(postsTable.draft, true),
    exists(db.select({ id: user.id }).from(user).where(active)),
    or(
      adminAccess === 'allowed'
        ? exists(
            db
              .select({ id: user.id })
              .from(user)
              .where(and(active, eq(user.role, 'admin'))),
          )
        : undefined,
      postIdsForCreator(db, userId),
      inArray(
        postsTable.id,
        db
          .select({ id: postViewerGrants.postId })
          .from(postViewerGrants)
          .where(eq(postViewerGrants.userId, userId)),
      ),
    ),
  )
}

export const canViewDraftPost = Effect.fn('authorization.canViewDraftPost')(function* (
  postId: string,
  userId: string,
) {
  const db = yield* Database

  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({ id: postsTable.id })
        .from(postsTable)
        .where(and(eq(postsTable.id, postId), draftPostReader(db, userId)))
        .limit(1),
    catch: () =>
      new DatabaseError({
        message: 'Failed to check draft post access',
        operation: 'select',
        table: 'posts',
      }),
  })

  return rows.length > 0
})
