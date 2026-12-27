import {
  type CreateListeningCollectionInput,
  type EditCollectionInput,
  type EditMixInput,
  ListeningDocument,
  type SaveMixesInput,
} from '@gbfm/api/listening'
import { and, count, desc, eq, sql, type SQL } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { user } from '@/db/auth.schema'
import { Database, type DatabaseClient } from '@/db/layer'
import {
  listeningCollectionsTable as collections,
  listeningMembershipsTable as memberships,
  savedMixesTable as mixes,
} from '@/db/listening.schema'
import { createPaginationMetadata } from '@/lib/pagination'
import { CommandAuthority } from '@/mcp/command-authority'

import { parseListeningSource } from './listening-import'
import {
  collectionDeleteClaimQuery,
  collectionDeleteQuery,
  insertCollectionQuery,
  insertSavedMixQuery,
  membershipClaimQuery,
  membershipMutationQuery,
  mixDeleteClaimQuery,
  mixDeleteFanoutQuery,
  mixDeleteQuery,
  ownedCollectionFilter,
  ownedMixFilter,
  updateCollectionQuery,
  updateMixQuery,
} from './listening-statements'

/** Expected workspace failures; persistence details never reach clients. */
export class ListeningError extends Schema.TaggedError<ListeningError>()('ListeningError', {
  reason: Schema.Literals(['invalid', 'not-found', 'conflict', 'access-denied', 'unavailable']),
}) {}

const query = <A>(run: () => PromiseLike<A>) =>
  Effect.tryPromise({
    try: () => Promise.resolve(run()),
    catch: () => new ListeningError({ reason: 'unavailable' }),
  })

const notFound = () => new ListeningError({ reason: 'not-found' })

// The malformed constant deliberately raises a SQLite error on authority loss,
// rolling the entire batch back instead of committing only its earlier statements.
const assertLiveAuthority = (db: DatabaseClient, guard: SQL) =>
  db
    .select({ authorized: sql`CASE WHEN ${guard} THEN 1 ELSE json('authority revoked') END` })
    .from(sql`(SELECT 1)`)

const writeGuard = Effect.fn('Listening.writeGuard')(function* (userId: string) {
  const authority = yield* CommandAuthority

  const checkpoint = yield* authority.checkpoint(['listening:read', 'listening:write']).pipe(
    Effect.mapError(
      (error) =>
        new ListeningError({
          reason: error.code === 'access_denied' ? 'access-denied' : 'unavailable',
        }),
    ),
  )

  if (checkpoint.actorId !== userId) return yield* new ListeningError({ reason: 'access-denied' })

  return checkpoint.liveGuard
})

/** A failed CAS never treats another owner's row as a stale version. */
const failedWrite = Effect.fn('Listening.failedWrite')(function* (
  userId: string,
  id: string,
  kind: 'mix' | 'collection',
) {
  const db = yield* Database
  const table = kind === 'mix' ? mixes : collections

  const [owned] = yield* query(() =>
    db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, id), eq(table.userId, userId))),
  )

  return yield* new ListeningError({ reason: owned ? 'conflict' : 'not-found' })
})

/** Reads only the authenticated listener's saves and memberships. */
export const listeningLibrary = Effect.fn('Listening.library')(function* (userId: string) {
  const db = yield* Database

  const saved = yield* query(() =>
    db.select().from(mixes).where(ownedMixFilter(userId)).orderBy(desc(mixes.createdAt)),
  )

  const owned = yield* query(() =>
    db
      .select({
        id: collections.id,
        title: collections.title,
        description: collections.description,
        published: collections.published,
        ownerName: user.name,
        version: sql<string>`'revision:' || ${collections.revision}`,
      })
      .from(collections)
      .innerJoin(user, eq(user.id, collections.userId))
      .where(ownedCollectionFilter(userId))
      .orderBy(desc(collections.createdAt)),
  )

  const links = yield* query(() =>
    db
      .select({ collectionId: memberships.collectionId, mixId: memberships.mixId })
      .from(memberships)
      .innerJoin(collections, eq(collections.id, memberships.collectionId))
      .innerJoin(mixes, eq(mixes.id, memberships.mixId))
      .where(and(ownedCollectionFilter(userId), ownedMixFilter(userId))),
  )

  return yield* Schema.decodeUnknownEffect(ListeningDocument)({
    mixes: saved.map((mix) => ({ ...mix, version: `revision:${mix.revision}` })),
    collections: owned,
    memberships: links,
  }).pipe(Effect.mapError(() => new ListeningError({ reason: 'unavailable' })))
})

const publicCollectionWhere = eq(collections.published, true)

const publicCollectionMetadata = {
  id: collections.id,
  title: collections.title,
  description: collections.description,
  published: collections.published,
  ownerName: user.name,
}

/** Public reads filter both collection and mix visibility in SQL, even for owners. */
export const publicListeningCollections = Effect.fn('Listening.public')(function* (id?: string) {
  const db = yield* Database

  const visible = yield* query(() =>
    db
      .select(publicCollectionMetadata)
      .from(collections)
      .innerJoin(user, eq(user.id, collections.userId))
      .where(and(publicCollectionWhere, id ? eq(collections.id, id) : undefined))
      .orderBy(desc(collections.createdAt)),
  )

  if (id && visible.length === 0) return yield* notFound()

  const entries = id
    ? yield* query(() =>
        db
          .select({ mix: mixes })
          .from(memberships)
          .innerJoin(mixes, eq(mixes.id, memberships.mixId))
          .innerJoin(collections, eq(collections.id, memberships.collectionId))
          .where(
            and(
              eq(collections.id, id),
              eq(collections.published, true),
              eq(mixes.published, true),
              eq(mixes.userId, collections.userId),
            ),
          )
          .orderBy(desc(mixes.createdAt)),
      )
    : []

  return yield* Schema.decodeUnknownEffect(ListeningDocument)({
    collections: visible,
    mixes: entries.map(({ mix }) => mix),
    memberships: [],
  }).pipe(Effect.mapError(() => new ListeningError({ reason: 'unavailable' })))
})

export const publicListeningCollectionsPage = Effect.fn('Listening.publicList')(function* ({
  limit,
  offset,
}: {
  limit: number
  offset: number
}) {
  const db = yield* Database

  const [counts, visible] = yield* Effect.all(
    [
      query(() => db.select({ total: count() }).from(collections).where(publicCollectionWhere)),
      query(() =>
        db
          .select(publicCollectionMetadata)
          .from(collections)
          .innerJoin(user, eq(user.id, collections.userId))
          .where(publicCollectionWhere)
          .orderBy(desc(collections.createdAt), desc(collections.id))
          .limit(limit)
          .offset(offset),
      ),
    ],
    { concurrency: 'unbounded' },
  )

  const projected = yield* Schema.decodeUnknownEffect(ListeningDocument)({
    collections: visible,
    mixes: [],
    memberships: [],
  }).pipe(Effect.mapError(() => new ListeningError({ reason: 'unavailable' })))

  return {
    collections: projected.collections,
    pagination: createPaginationMetadata(counts[0]?.total ?? 0, limit, offset),
  }
})

/** Published listening collection/member page, using the existing anonymous ownership predicates. */
export const publicListeningCollectionPage = Effect.fn('Listening.publicPage')(function* (
  id: string,
  { limit, offset }: { limit: number; offset: number },
) {
  const db = yield* Database

  const visible = yield* query(() =>
    db
      .select({
        id: collections.id,
        title: collections.title,
        description: collections.description,
        ownerName: user.name,
      })
      .from(collections)
      .innerJoin(user, eq(user.id, collections.userId))
      .where(and(eq(collections.id, id), eq(collections.published, true)))
      .limit(1),
  )

  if (!visible[0]) return yield* notFound()

  const where = and(
    eq(collections.id, id),
    eq(collections.published, true),
    eq(mixes.published, true),
    eq(mixes.userId, collections.userId),
  )

  const totals = yield* query(() =>
    db
      .select({ total: count() })
      .from(memberships)
      .innerJoin(mixes, eq(mixes.id, memberships.mixId))
      .innerJoin(collections, eq(collections.id, memberships.collectionId))
      .where(where),
  )

  const entries = yield* query(() =>
    db
      .select({
        id: mixes.id,
        title: mixes.title,
        url: mixes.url,
        platform: mixes.platform,
        notes: mixes.notes,
        status: mixes.status,
      })
      .from(memberships)
      .innerJoin(mixes, eq(mixes.id, memberships.mixId))
      .innerJoin(collections, eq(collections.id, memberships.collectionId))
      .where(where)
      .orderBy(desc(mixes.createdAt), desc(mixes.id))
      .limit(limit)
      .offset(offset),
  )

  return {
    collection: visible[0],
    mixes: entries,
    pagination: createPaginationMetadata(totals[0]?.total ?? 0, limit, offset),
  }
})

/** Atomic, idempotent bulk save: importing again preserves existing notes and state. */
export const saveListeningMixes = Effect.fn('Listening.save')(function* (
  userId: string,
  input: typeof SaveMixesInput.Type,
) {
  const db = yield* Database
  const liveGuard = yield* writeGuard(userId)

  const sources = yield* Effect.forEach(input.items, (item) =>
    Effect.gen(function* () {
      const source = yield* parseListeningSource(item.url).pipe(
        Effect.mapError(() => new ListeningError({ reason: 'invalid' })),
      )

      if (!item.title.trim()) return yield* new ListeningError({ reason: 'invalid' })

      return { ...source, title: item.title.trim(), userId }
    }),
  )

  // D1 has a bound-parameter limit: each small insert is one statement in an atomic batch.
  const statements = sources.map((source) =>
    insertSavedMixQuery(db, {
      id: crypto.randomUUID(),
      actorId: userId,
      url: source.url,
      platform: source.platform,
      embedUrl: source.embedUrl,
      title: source.title,
      marker: null,
      createdAt: Date.now(),
      guard: liveGuard,
    }),
  )

  const [first, ...rest] = statements

  if (first) yield* query(() => db.batch([first, ...rest, assertLiveAuthority(db, liveGuard)]))
  yield* writeGuard(userId)
})

/** Owner-scoped edit; unpublished notes never become public via collection membership. */
export const editListeningMix = Effect.fn('Listening.editMix')(function* (
  userId: string,
  id: string,
  input: typeof EditMixInput.Type,
) {
  if (!input.title.trim()) yield* new ListeningError({ reason: 'invalid' })
  const db = yield* Database
  const liveGuard = yield* writeGuard(userId)

  const rows = yield* query(() =>
    updateMixQuery(db, {
      actorId: userId,
      mixId: id,
      expectedRevision: Number(input.expectedVersion.slice('revision:'.length)),
      marker: null,
      guard: liveGuard,
      values: {
        title: input.title.trim(),
        notes: input.notes,
        status: input.status,
        published: input.published,
      },
    }),
  )

  if (!rows.length) yield* failedWrite(userId, id, 'mix')
})

/** Creates or edits an owner's named collection. */
export const writeListeningCollection = Effect.fn('Listening.writeCollection')(function* (
  userId: string,
  input: typeof CreateListeningCollectionInput.Type | typeof EditCollectionInput.Type,
  id?: string,
) {
  if (!input.title.trim()) yield* new ListeningError({ reason: 'invalid' })
  const db = yield* Database
  const liveGuard = yield* writeGuard(userId)

  const values = {
    title: input.title.trim(),
    description: input.description,
    published: input.published,
  }

  if (!id) {
    const rows = yield* query(() =>
      insertCollectionQuery(db, {
        id: crypto.randomUUID(),
        actorId: userId,
        title: values.title,
        description: values.description,
        published: values.published,
        marker: null,
        createdAt: Date.now(),
        guard: liveGuard,
      }),
    )

    if (!rows.length) yield* writeGuard(userId)

    return
  }

  const expectedVersion =
    'expectedVersion' in input
      ? input.expectedVersion
      : yield* new ListeningError({ reason: 'invalid' })

  const rows = yield* query(() =>
    updateCollectionQuery(db, {
      actorId: userId,
      collectionId: id,
      expectedRevision: Number(expectedVersion.slice('revision:'.length)),
      marker: null,
      guard: liveGuard,
      values,
    }),
  )

  if (!rows.length) yield* failedWrite(userId, id, 'collection')
})

/** Membership writes require ownership of both sides, checked in the write itself. */
export const setListeningMembership = Effect.fn('Listening.membership')(function* (
  userId: string,
  collectionId: string,
  mixId: string,
  included: boolean,
  expectedVersion: string,
) {
  const db = yield* Database
  const liveGuard = yield* writeGuard(userId)
  const attemptId = crypto.randomUUID()

  const claim = membershipClaimQuery(db, {
    actorId: userId,
    collectionId,
    mixId,
    expectedRevision: Number(expectedVersion.slice('revision:'.length)),
    attemptId,
    guard: liveGuard,
  })

  const mutation = membershipMutationQuery(db, {
    actorId: userId,
    collectionId,
    mixId,
    included,
    attemptId,
    guard: liveGuard,
  })

  // A losing CAS cannot run coupled DML: the physical-attempt marker is fresh each time.
  const [rows] = yield* query(() => db.batch([claim, mutation, assertLiveAuthority(db, liveGuard)]))

  if (!rows.length) {
    const [mix] = yield* query(() =>
      db
        .select({ id: mixes.id })
        .from(mixes)
        .where(and(eq(mixes.id, mixId), ownedMixFilter(userId)))
        .limit(1),
    )

    if (!mix) yield* notFound()
    yield* failedWrite(userId, collectionId, 'collection')
  }
})

/** Removes a save or collection only when owned; dependent memberships cascade. */
export const deleteListeningItem = Effect.fn('Listening.delete')(function* (
  userId: string,
  id: string,
  kind: 'mix' | 'collection',
  expectedVersion: string,
) {
  const db = yield* Database
  const liveGuard = yield* writeGuard(userId)
  const attemptId = crypto.randomUUID()

  if (kind === 'collection') {
    const claim = collectionDeleteClaimQuery(db, {
      actorId: userId,
      collectionId: id,
      expectedRevision: Number(expectedVersion.slice('revision:'.length)),
      attemptId,
      guard: liveGuard,
    })

    const deletion = collectionDeleteQuery(db, {
      actorId: userId,
      collectionId: id,
      attemptId,
      guard: liveGuard,
    })

    const [rows] = yield* query(() =>
      db.batch([claim, deletion, assertLiveAuthority(db, liveGuard)]),
    )

    if (!rows.length) yield* failedWrite(userId, id, kind)

    return
  }

  const claim = mixDeleteClaimQuery(db, {
    actorId: userId,
    mixId: id,
    expectedRevision: Number(expectedVersion.slice('revision:'.length)),
    attemptId,
    guard: liveGuard,
  })

  const fanout = mixDeleteFanoutQuery(db, {
    actorId: userId,
    mixId: id,
    attemptId,
    guard: liveGuard,
  })

  const deletion = mixDeleteQuery(db, {
    actorId: userId,
    mixId: id,
    attemptId,
    guard: liveGuard,
  })

  // Revision invalidation and FK cascade share one atomic batch; no stale collection survives.
  const [rows] = yield* query(() =>
    db.batch([claim, fanout, deletion, assertLiveAuthority(db, liveGuard)]),
  )

  if (!rows.length) yield* failedWrite(userId, id, kind)
})
