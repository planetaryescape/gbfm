import { sql } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import {
  executeMusicWrite,
  MusicWriteError,
  MusicWriteIntent,
  type MusicWriteRequest,
} from '@/services/music-entity/write-intent'

import { CatalogueDeleteTarget } from './contracts'
import { catalogueDeleteBlockingDependencies, catalogueDeleteStatements } from './delete-statements'

const tables = {
  artist: 'music_artists',
  album: 'music_albums',
  track: 'music_tracks',
  label: 'music_labels',
} as const

/** Shared authoritative catalogue deletion used by session HTTP and MCP.
 * The caller supplies live authority and the same-DB operation store through
 * MusicWriteRequest. The original observed revision and request identity stay
 * unchanged across retries, including after the target row is gone.
 */
export const deleteCatalogueEntity = Effect.fn('catalogueDelete.delete')(function* (
  rawTarget: CatalogueDeleteTarget,
  write?: MusicWriteRequest,
) {
  if (!write)
    return yield* new MusicWriteError({
      code: 'precondition_required',
      message: 'An observed revision and request ID are required.',
    })

  const target = yield* Schema.decodeUnknownEffect(CatalogueDeleteTarget)(rawTarget).pipe(
    Effect.mapError(
      () =>
        new MusicWriteError({ code: 'invalid_input', message: 'Invalid catalogue delete target.' }),
    ),
  )

  const db = yield* Database
  const table = sql.identifier(tables[target.entityType])

  return yield* executeMusicWrite(write.intent, write.context, {
    operation: `delete_music_${target.entityType}`,
    target,
    disclosure: 'deleted',
    normalizedInput: null,
    prepare: Effect.gen(function* () {
      const raw = yield* Effect.tryPromise({
        try: () =>
          db.get(
            sql`SELECT revision,
              CASE WHEN (${catalogueDeleteBlockingDependencies(target)}) THEN 0 ELSE 1 END AS blocked
              FROM ${table} WHERE id=${target.entityId}`,
          ),
        catch: () =>
          new MusicWriteError({
            code: 'unavailable',
            message: 'Catalogue deletion preparation unavailable.',
          }),
      })

      if (!raw)
        return yield* new MusicWriteError({
          code: 'not_found',
          message: 'Catalogue entity not found.',
        })

      const observed = yield* Schema.decodeUnknownEffect(
        Schema.Struct({
          revision: MusicWriteIntent.fields.expectedRevision,
          blocked: Schema.Literals([0, 1]),
        }),
      )(raw).pipe(
        Effect.mapError(
          () =>
            new MusicWriteError({
              code: 'unavailable',
              message: 'Catalogue entity state unavailable.',
            }),
        ),
      )

      if (observed.revision !== write.intent.expectedRevision)
        return yield* new MusicWriteError({
          code: 'conflict',
          message: 'Catalogue revision changed.',
        })

      if (observed.blocked === 1)
        return yield* new MusicWriteError({
          code: 'conflict',
          message: 'Catalogue deletion is blocked by dependent records.',
        })

      return {
        build: (attempt) =>
          catalogueDeleteStatements({
            target,
            expectedRevision: write.intent.expectedRevision,
            attempt,
          }),
      }
    }),
  })
})
