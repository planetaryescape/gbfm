import { sql } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import { DatabaseError, NotFoundError, ValidationError } from '@/errors'

import {
  CatalogueDeleteObserved,
  CatalogueDeleteRevision,
  CatalogueDeleteTarget,
} from './contracts'

const tables = {
  artist: 'music_artists',
  album: 'music_albums',
  track: 'music_tracks',
  label: 'music_labels',
} as const

const ObservedRow = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  revision: CatalogueDeleteRevision,
})

/** Admin read-for-edit observation for deletion. Reuses the shared catalogue
 * revision column without exposing label content, links, source claims or actor
 * metadata. Never reserves a revision or writes a receipt.
 */
export const observeCatalogueEntityForDelete = Effect.fn('catalogueDelete.observe')(function* (
  rawTarget: CatalogueDeleteTarget,
) {
  const target = yield* Schema.decodeUnknownEffect(CatalogueDeleteTarget)(rawTarget).pipe(
    Effect.mapError(() => new ValidationError({ message: 'Invalid catalogue delete target.' })),
  )

  const db = yield* Database
  const table = sql.identifier(tables[target.entityType])

  const nameColumn =
    target.entityType === 'artist' || target.entityType === 'label' ? sql`name` : sql`title`

  const raw = yield* Effect.tryPromise({
    try: () =>
      db.get(
        sql`SELECT ${nameColumn} AS name, slug, revision FROM ${table} WHERE id=${target.entityId}`,
      ),
    catch: () =>
      new DatabaseError({
        message: 'Failed to observe catalogue entity.',
        operation: 'select',
        table: tables[target.entityType],
      }),
  })

  if (!raw)
    return yield* new NotFoundError({
      message: 'Catalogue entity not found.',
      resource: 'CatalogueEntity',
      id: target.entityId,
    })

  const row = yield* Schema.decodeUnknownEffect(ObservedRow)(raw).pipe(
    Effect.mapError(
      () =>
        new DatabaseError({
          message: 'Catalogue entity state unavailable.',
          operation: 'select',
          table: tables[target.entityType],
        }),
    ),
  )

  return yield* Schema.decodeUnknownEffect(CatalogueDeleteObserved)({
    ...target,
    ...row,
  }).pipe(
    Effect.mapError(
      () =>
        new DatabaseError({
          message: 'Catalogue entity state unavailable.',
          operation: 'select',
          table: tables[target.entityType],
        }),
    ),
  )
})
