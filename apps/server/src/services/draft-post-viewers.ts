import { and, eq, exists, gt, not, sql, type SQL } from 'drizzle-orm'
import { Clock, Effect } from 'effect'

import { user } from '@/db/auth.schema'
import { postIdsForCreator } from '@/db/creator-membership'
import { Database, type DatabaseClient } from '@/db/layer'
import { postViewerGrants } from '@/db/post-viewer-grant.schema'
import { postsTable } from '@/db/post.schema'
import { DatabaseError, NotFoundError } from '@/errors'

export interface DraftPostViewerManager {
  readonly userId: string
  readonly access: 'owned' | 'creator-or-admin'
}

export interface DraftPostViewerChange {
  readonly postId: string
  readonly viewerId: string
  readonly action: 'add' | 'revoke'
}

const notFound = (postId: string) =>
  new NotFoundError({ message: 'Draft post or viewer not found', resource: 'post', id: postId })

const databaseError = (operation: 'select' | 'insert' | 'delete') =>
  new DatabaseError({
    message: 'Draft post viewer operation failed',
    operation,
    table: 'post_viewer_grants',
  })

const manageableDraft = (db: DatabaseClient, postId: string, manager: DraftPostViewerManager) => {
  const account = db
    .select({ admin: sql<number>`${user.role} = 'admin'` })
    .from(user)
    .where(and(eq(user.id, manager.userId), eq(user.banned, false)))

  const ownership = postIdsForCreator(db, manager.userId)
  const authority = manager.access === 'owned' ? ownership : sql`(${ownership} OR (${account}))`

  return and(
    eq(postsTable.id, postId),
    eq(postsTable.type, 'post'),
    eq(postsTable.draft, true),
    exists(account),
    authority,
  )
}

export const listDraftPostViewers = Effect.fn('post.listDraftPostViewers')(function* (
  postId: string,
  manager: DraftPostViewerManager,
  after?: string,
) {
  const db = yield* Database

  const viewers = db
    .select({ id: user.id, name: user.name, username: user.username })
    .from(postViewerGrants)
    .innerJoin(user, eq(user.id, postViewerGrants.userId))
    .where(
      and(
        eq(postViewerGrants.postId, postId),
        after ? gt(postViewerGrants.userId, after) : undefined,
      ),
    )
    .orderBy(postViewerGrants.userId)
    .limit(51)
    .as('viewer')

  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          viewer: { id: viewers.id, name: viewers.name, username: viewers.username },
        })
        .from(postsTable)
        .leftJoin(viewers, sql`true`)
        .where(manageableDraft(db, postId, manager))
        .orderBy(viewers.id),
    catch: () => databaseError('select'),
  })

  if (!rows.length) return yield* notFound(postId)

  const page = rows.flatMap(({ viewer }) => (viewer ? [viewer] : [])).slice(0, 50)

  return { viewers: page, next: rows.length > 50 ? (page.at(-1)?.id ?? null) : null }
})

export const canManageDraftPostViewers = Effect.fn('post.canManageDraftPostViewers')(function* (
  postId: string,
  manager: DraftPostViewerManager,
) {
  const db = yield* Database

  const row = yield* Effect.tryPromise({
    try: () =>
      db
        .select({ id: postsTable.id })
        .from(postsTable)
        .where(manageableDraft(db, postId, manager))
        .get(),
    catch: () => databaseError('select'),
  })

  return row !== undefined
})

export const draftPostViewerChange = (
  db: DatabaseClient,
  change: DraftPostViewerChange,
  manager: DraftPostViewerManager,
  now: number,
  liveGuard?: SQL,
) => {
  const { postId, viewerId, action } = change

  const authorizedDraft = db
    .select({ id: postsTable.id })
    .from(postsTable)
    .where(manageableDraft(db, postId, manager))

  const activeViewer = db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.id, viewerId), eq(user.banned, false)))

  const eligible = sql`${exists(authorizedDraft)} AND (${action === 'add' ? exists(activeViewer) : sql`true`})`
  const whereGrant = and(eq(postViewerGrants.postId, postId), eq(postViewerGrants.userId, viewerId))

  const grantExists = exists(
    db.select({ id: postViewerGrants.userId }).from(postViewerGrants).where(whereGrant),
  )

  const permitted = sql`${eligible} AND (${liveGuard ?? sql`true`})`

  const mutation =
    action === 'add'
      ? db
          .insert(postViewerGrants)
          .select(
            db
              .select({
                postId: postsTable.id,
                userId: sql<string>`${viewerId}`.as('user_id'),
                grantedByUserId: sql<string>`${manager.userId}`.as('granted_by_user_id'),
                grantedAt: sql<number>`${now}`.as('granted_at'),
              })
              .from(postsTable)
              .where(and(eq(postsTable.id, postId), permitted)),
          )
          .onConflictDoNothing({ target: [postViewerGrants.postId, postViewerGrants.userId] })
      : db.delete(postViewerGrants).where(and(whereGrant, permitted))

  return {
    eligible,
    mutation,
    applied: sql`${permitted} AND (${action === 'add' ? grantExists : not(grantExists)})`,
  }
}

export const changeDraftPostViewer = Effect.fn('post.changeDraftPostViewer')(function* (
  change: DraftPostViewerChange,
  manager: DraftPostViewerManager,
) {
  const db = yield* Database
  const plan = draftPostViewerChange(db, change, manager, yield* Clock.currentTimeMillis)

  const [, rows] = yield* Effect.tryPromise({
    try: () =>
      db.batch([
        plan.mutation,
        db
          .select({ id: postsTable.id })
          .from(postsTable)
          .where(and(eq(postsTable.id, change.postId), plan.applied)),
      ]),
    catch: () => databaseError(change.action === 'add' ? 'insert' : 'delete'),
  })

  if (!rows.length) return yield* notFound(change.postId)

  return undefined
})
