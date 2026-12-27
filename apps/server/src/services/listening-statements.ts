import { and, eq, lt, not, sql, type SQL } from 'drizzle-orm'

import { user } from '@/db/auth.schema'
import type { DatabaseClient } from '@/db/layer'
import {
  listeningCollectionsTable as collections,
  listeningMembershipsTable as memberships,
  savedMixesTable as mixes,
} from '@/db/listening.schema'

export const maximumRevision = Number.MAX_SAFE_INTEGER

type MixStatus = 'to-listen' | 'listening' | 'listened'

export interface MixUpdateValues {
  readonly title?: string
  readonly notes?: string
  readonly status?: MixStatus
  readonly published?: boolean
}

export interface CollectionUpdateValues {
  title?: string
  description?: string
  published?: boolean
}

interface MixUpdatePatch {
  title?: string
  notes?: string
  status?: MixStatus
  published?: boolean
  revision: SQL
  lastOperationId: string | null
}

interface CollectionUpdatePatch {
  title?: string
  description?: string
  published?: boolean
  revision: SQL
  lastOperationId: string | null
}

export const ownedMixFilter = (actorId: string): SQL => eq(mixes.userId, actorId)

export const ownedCollectionFilter = (actorId: string): SQL => eq(collections.userId, actorId)

export const mixAttemptWinner = (actorId: string, mixId: string, attemptId: string): SQL =>
  sql`exists(select 1 from saved_mixes where id=${mixId} and user_id=${actorId} and last_operation_id=${attemptId})`

export const collectionAttemptWinner = (
  actorId: string,
  collectionId: string,
  attemptId: string,
): SQL =>
  sql`exists(select 1 from listening_collections where id=${collectionId} and user_id=${actorId} and last_operation_id=${attemptId})`

const ownedMixExists = (actorId: string, mixId: string): SQL =>
  sql`exists(select 1 from saved_mixes where id=${mixId} and user_id=${actorId})`

const mixCollectionMembership = (mixId: string): SQL =>
  sql`listening_collections.id in (select collection_id from listening_memberships where mix_id=${mixId})`

const collectionOverflowForMix = (mixId: string): SQL =>
  sql`exists(select 1 from listening_collections where id in (select collection_id from listening_memberships where mix_id=${mixId}) and revision >= ${maximumRevision})`

type Guarded = { readonly guard: SQL }

type SavedMixPlatform = 'youtube' | 'spotify' | 'soundcloud' | 'mixcloud'

interface SavedMixInsertInput extends Guarded {
  readonly id: string
  readonly actorId: string
  readonly url: string
  readonly platform: SavedMixPlatform
  readonly embedUrl: string | null
  readonly title: string
  readonly marker: string | null
  readonly createdAt: number
}

const insertSavedMixSelect = (db: DatabaseClient, input: SavedMixInsertInput) =>
  db.insert(mixes).select(
    db
      .select({
        id: sql<string>`${input.id}`.as('id'),
        userId: sql<string>`${input.actorId}`.as('user_id'),
        url: sql<string>`${input.url}`.as('url'),
        platform: sql<string>`${input.platform}`.as('platform'),
        embedUrl: sql<string | null>`${input.embedUrl}`.as('embed_url'),
        title: sql<string>`${input.title}`.as('title'),
        notes: sql<string>`''`.as('notes'),
        status: sql<string>`'to-listen'`.as('status'),
        published: sql<boolean>`0`.as('published'),
        revision: sql<number>`1`.as('revision'),
        lastOperationId: sql<string | null>`${input.marker}`.as('last_operation_id'),
        createdAt: sql<number>`${input.createdAt}`.as('created_at'),
      })
      .from(user)
      .where(and(eq(user.id, input.actorId), input.guard)),
  )

export const insertSavedMixQuery = (db: DatabaseClient, input: SavedMixInsertInput) =>
  insertSavedMixSelect(db, input).onConflictDoNothing({ target: [mixes.userId, mixes.url] })

export const markSavedMixQuery = (
  db: DatabaseClient,
  input: SavedMixInsertInput & { readonly marker: string },
) =>
  insertSavedMixSelect(db, input).onConflictDoUpdate({
    target: [mixes.userId, mixes.url],
    set: { lastOperationId: input.marker },
    setWhere: input.guard,
  })

export const updateMixQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly mixId: string
    readonly expectedRevision: number
    readonly marker: string | null
    readonly values: MixUpdateValues
  },
) => {
  const patch: MixUpdatePatch = {
    revision: sql`${mixes.revision} + 1`,
    lastOperationId: input.marker,
  }

  if (input.values.title !== undefined) patch.title = input.values.title

  if (input.values.notes !== undefined) patch.notes = input.values.notes

  if (input.values.status !== undefined) patch.status = input.values.status

  if (input.values.published !== undefined) patch.published = input.values.published

  return db
    .update(mixes)
    .set(patch)
    .where(
      and(
        eq(mixes.userId, input.actorId),
        eq(mixes.id, input.mixId),
        input.guard,
        eq(mixes.revision, input.expectedRevision),
        lt(mixes.revision, maximumRevision),
      ),
    )
    .returning({ id: mixes.id })
}

export const updateCollectionQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly collectionId: string
    readonly expectedRevision: number
    readonly marker: string | null
    readonly values: CollectionUpdateValues
  },
) => {
  const patch: CollectionUpdatePatch = {
    revision: sql`${collections.revision} + 1`,
    lastOperationId: input.marker,
  }

  if (input.values.title !== undefined) patch.title = input.values.title

  if (input.values.description !== undefined) patch.description = input.values.description

  if (input.values.published !== undefined) patch.published = input.values.published

  return db
    .update(collections)
    .set(patch)
    .where(
      and(
        eq(collections.userId, input.actorId),
        eq(collections.id, input.collectionId),
        input.guard,
        eq(collections.revision, input.expectedRevision),
        lt(collections.revision, maximumRevision),
      ),
    )
    .returning({ id: collections.id })
}

export const insertCollectionQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly id: string
    readonly actorId: string
    readonly title: string
    readonly description: string
    readonly published: boolean
    readonly marker: string | null
    readonly createdAt: number
  },
) =>
  db
    .insert(collections)
    .select(
      db
        .select({
          id: sql<string>`${input.id}`.as('id'),
          userId: sql<string>`${input.actorId}`.as('user_id'),
          title: sql<string>`${input.title}`.as('title'),
          description: sql<string>`${input.description}`.as('description'),
          published: sql<boolean>`${Number(input.published)}`.as('published'),
          revision: sql<number>`1`.as('revision'),
          lastOperationId: sql<string | null>`${input.marker}`.as('last_operation_id'),
          createdAt: sql<number>`${input.createdAt}`.as('created_at'),
        })
        .from(user)
        .where(and(eq(user.id, input.actorId), input.guard)),
    )
    .returning({ id: collections.id })

export const membershipClaimQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly collectionId: string
    readonly mixId: string
    readonly expectedRevision: number
    readonly attemptId: string
  },
) =>
  db
    .update(collections)
    .set({
      revision: sql<number>`${collections.revision} + 1`,
      lastOperationId: input.attemptId,
    })
    .where(
      and(
        eq(collections.id, input.collectionId),
        eq(collections.userId, input.actorId),
        eq(collections.revision, input.expectedRevision),
        input.guard,
        lt(collections.revision, maximumRevision),
        ownedMixExists(input.actorId, input.mixId),
      ),
    )
    .returning({ id: collections.id })

export const membershipMutationQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly collectionId: string
    readonly mixId: string
    readonly attemptId: string
    readonly included: boolean
  },
) =>
  input.included
    ? db
        .insert(memberships)
        .select(
          db
            .select({ collectionId: collections.id, mixId: mixes.id })
            .from(collections)
            .innerJoin(mixes, eq(mixes.userId, collections.userId))
            .where(
              and(
                eq(collections.id, input.collectionId),
                eq(mixes.id, input.mixId),
                eq(collections.userId, input.actorId),
                eq(collections.lastOperationId, input.attemptId),
                input.guard,
              ),
            ),
        )
        .onConflictDoNothing()
    : db
        .delete(memberships)
        .where(
          and(
            eq(memberships.collectionId, input.collectionId),
            eq(memberships.mixId, input.mixId),
            collectionAttemptWinner(input.actorId, input.collectionId, input.attemptId),
            ownedMixExists(input.actorId, input.mixId),
            input.guard,
          ),
        )

export const mixDeleteClaimQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly mixId: string
    readonly expectedRevision: number
    readonly attemptId: string
  },
) =>
  db
    .update(mixes)
    .set({ lastOperationId: input.attemptId })
    .where(
      and(
        eq(mixes.id, input.mixId),
        eq(mixes.userId, input.actorId),
        eq(mixes.revision, input.expectedRevision),
        not(collectionOverflowForMix(input.mixId)),
        input.guard,
      ),
    )
    .returning({ id: mixes.id })

export const mixDeleteFanoutQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly mixId: string
    readonly attemptId: string
  },
) =>
  db
    .update(collections)
    .set({
      revision: sql<number>`${collections.revision} + 1`,
      lastOperationId: null,
    })
    .where(
      and(
        mixCollectionMembership(input.mixId),
        mixAttemptWinner(input.actorId, input.mixId, input.attemptId),
        input.guard,
      ),
    )
    .returning({ id: collections.id })

export const mixDeleteQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly mixId: string
    readonly attemptId: string
  },
) =>
  db
    .delete(mixes)
    .where(
      and(
        eq(mixes.id, input.mixId),
        eq(mixes.userId, input.actorId),
        eq(mixes.lastOperationId, input.attemptId),
        input.guard,
      ),
    )
    .returning({ id: mixes.id })

export const collectionDeleteClaimQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly collectionId: string
    readonly expectedRevision: number
    readonly attemptId: string
  },
) =>
  db
    .update(collections)
    .set({ lastOperationId: input.attemptId })
    .where(
      and(
        eq(collections.id, input.collectionId),
        eq(collections.userId, input.actorId),
        eq(collections.revision, input.expectedRevision),
        input.guard,
      ),
    )
    .returning({ id: collections.id })

export const collectionDeleteQuery = (
  db: DatabaseClient,
  input: Guarded & {
    readonly actorId: string
    readonly collectionId: string
    readonly attemptId: string
  },
) =>
  db
    .delete(collections)
    .where(
      and(
        eq(collections.id, input.collectionId),
        eq(collections.userId, input.actorId),
        eq(collections.lastOperationId, input.attemptId),
        input.guard,
      ),
    )
    .returning({ id: collections.id })
