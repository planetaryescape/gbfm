import { LINK_STATUS, type LinkStatus } from '@gbfm/core/status'
import { and, eq, sql, type SQL } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { Effect, Schema } from 'effect'

import { Database, type DatabaseClient } from '@/db/layer'
import {
  type InsertMusicEntityLink,
  type MusicEntityType,
  musicEntityLinksTable,
} from '@/db/music-entity.schema'
import { DatabaseError, getErrorMessage } from '@/errors'
import {
  parseMusicSource,
  type ParsedMusicSource,
} from '@/services/canonical-music-identity/music-source'

import { requireInserted, requireOne } from './shared'

const linkWriteTables: Record<MusicEntityType, string> = {
  artist: 'music_artists',
  album: 'music_albums',
  track: 'music_tracks',
  playlist: 'music_playlists',
  label: 'music_labels',
}

const linkWriteDialect = new SQLiteSyncDialect()

const prepareLinkWrite = (db: DatabaseClient, statement: SQL) => {
  const query = linkWriteDialect.sqlToQuery(statement)

  return db.$client.prepare(query.sql).bind(...query.params)
}

const linkParentWinner = (entityType: MusicEntityType, entityId: string, attemptId: string) =>
  sql`EXISTS (SELECT 1 FROM ${sql.identifier(linkWriteTables[entityType])}
    WHERE id = ${entityId} AND last_operation_id = ${attemptId})`

const linkSourceGuard = (
  entityType: MusicEntityType,
  entityId: string,
  source: ParsedMusicSource | undefined,
): SQL =>
  source
    ? sql`NOT EXISTS (SELECT 1 FROM music_source_aliases
          WHERE normalized_url = ${source.normalizedUrl} AND source_key <> ${source.sourceKey})
        AND NOT EXISTS (SELECT 1 FROM music_source_identities
          WHERE source_key = ${source.sourceKey}
            AND NOT (state = 'resolved' AND entity_type = ${entityType} AND entity_id = ${entityId}))`
    : sql`1`

const bumpLinkParent = (
  db: DatabaseClient,
  entityType: MusicEntityType,
  entityId: string,
  attemptId: string,
  guard: SQL,
) =>
  prepareLinkWrite(
    db,
    sql`UPDATE ${sql.identifier(linkWriteTables[entityType])}
      SET revision = revision + 1, last_operation_id = ${attemptId}
      WHERE id = ${entityId} AND revision < ${Number.MAX_SAFE_INTEGER} AND (${guard})`,
  )

export const getLinksForEntityEffect = (
  entityType: MusicEntityType,
  entityId: string,
  statusFilter?: LinkStatus,
) =>
  Effect.gen(function* () {
    const db = yield* Database

    return yield* Effect.tryPromise({
      try: () => {
        const conditions = [
          eq(musicEntityLinksTable.entityType, entityType),
          eq(musicEntityLinksTable.entityId, entityId),
        ]

        if (statusFilter) {
          conditions.push(eq(musicEntityLinksTable.status, statusFilter))
        }

        return db
          .select()
          .from(musicEntityLinksTable)
          .where(and(...conditions))
          .orderBy(musicEntityLinksTable.platform)
      },
      catch: (e) =>
        new DatabaseError({
          message: `Failed to get links: ${getErrorMessage(e)}`,
          operation: 'select',
          table: 'music_entity_links',
        }),
    })
  }).pipe(
    Effect.withSpan('musicEntity.getLinksForEntity.query', {
      attributes: { entityType, entityId },
    }),
    Effect.tap((rows) => Effect.annotateCurrentSpan('resultCount', rows.length)),
    Effect.withSpan('musicEntity.getLinksForEntity', {
      attributes: { entityType, entityId },
    }),
  )

export const addLinkEffect = Effect.fn('musicEntity.addLink')(function* (
  data: InsertMusicEntityLink,
) {
  const db = yield* Database
  const now = new Date()
  const attemptId = crypto.randomUUID()

  const entityType = yield* Schema.decodeUnknownEffect(
    Schema.Literals(['artist', 'album', 'track', 'playlist', 'label']),
  )(data.entityType).pipe(
    Effect.mapError(
      () =>
        new DatabaseError({
          message: 'Failed to add link: invalid entity type',
          operation: 'insert',
          table: 'music_entity_links',
        }),
    ),
  )

  let source: ParsedMusicSource | undefined

  if (entityType !== 'label')
    source = yield* parseMusicSource(data.url, entityType).pipe(
      Effect.catchTag('MusicSourceInvalid', () => Effect.succeed(undefined)),
    )

  const sourceGuard = linkSourceGuard(entityType, data.entityId, source)

  const winner = sql`(${linkSourceGuard(entityType, data.entityId, source)})
    AND (${linkParentWinner(entityType, data.entityId, attemptId)})`

  const applied = yield* Effect.tryPromise({
    try: async () => {
      const results = await db.$client.batch([
        bumpLinkParent(db, entityType, data.entityId, attemptId, sourceGuard),
        prepareLinkWrite(
          db,
          sql`INSERT INTO music_entity_links (
              id, entity_type, entityId, platform, url, status, scrapedAt, verifiedAt,
              verifiedBy, metadata, createdAt, updatedAt
            ) SELECT ${crypto.randomUUID()}, ${entityType}, ${data.entityId},
              ${data.platform}, ${data.url}, ${data.status ?? LINK_STATUS.VERIFIED},
              ${data.scrapedAt?.getTime() ?? null}, ${data.verifiedAt?.getTime() ?? null},
              ${data.verifiedBy ?? null},
              ${data.metadata ? JSON.stringify(data.metadata) : null},
              ${now.getTime()}, ${now.getTime()}
            WHERE (${winner})
            ON CONFLICT(entity_type, entityId, platform) DO UPDATE SET
              url = excluded.url, status = excluded.status,
              scrapedAt = excluded.scrapedAt, verifiedAt = excluded.verifiedAt,
              metadata = excluded.metadata, updatedAt = excluded.updatedAt
            WHERE (${winner})`,
        ),
      ])

      return (results[0]?.meta.changes ?? 0) > 0
    },
    catch: (e) =>
      new DatabaseError({
        message: `Failed to add link: ${getErrorMessage(e)}`,
        operation: 'insert',
        table: 'music_entity_links',
      }),
  })

  if (!applied)
    return yield* new DatabaseError({
      message: 'Failed to add link: target unavailable',
      operation: 'insert',
      table: 'music_entity_links',
    })

  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select()
        .from(musicEntityLinksTable)
        .where(
          and(
            eq(musicEntityLinksTable.entityType, entityType),
            eq(musicEntityLinksTable.entityId, data.entityId),
            eq(musicEntityLinksTable.platform, data.platform),
          ),
        )
        .limit(1),
    catch: (e) =>
      new DatabaseError({
        message: `Failed to add link: ${getErrorMessage(e)}`,
        operation: 'select',
        table: 'music_entity_links',
      }),
  })

  return yield* requireInserted(rows, 'music_entity_links')
})

export const updateLinkStatusEffect = (
  entityType: MusicEntityType,
  entityId: string,
  linkId: string,
  status: LinkStatus,
  verifiedBy?: string,
  metadata?: InsertMusicEntityLink['metadata'],
) =>
  Effect.gen(function* () {
    const db = yield* Database
    const now = new Date()
    const attemptId = crypto.randomUUID()

    const linkExists = sql`EXISTS (SELECT 1 FROM music_entity_links
      WHERE id = ${linkId} AND entity_type = ${entityType} AND entityId = ${entityId})`

    const winner = sql`${linkParentWinner(entityType, entityId, attemptId)} AND (${linkExists})`
    const assignments: Array<SQL> = [sql`status = ${status}`, sql`updatedAt = ${now.getTime()}`]

    if (status === LINK_STATUS.VERIFIED) {
      assignments.push(sql`verifiedAt = ${now.getTime()}`)
      assignments.push(sql`verifiedBy = ${verifiedBy ?? null}`)
    }

    if (metadata) {
      assignments.push(sql`metadata = ${JSON.stringify(metadata)}`)
    }

    const applied = yield* Effect.tryPromise({
      try: async () => {
        const results = await db.$client.batch([
          bumpLinkParent(db, entityType, entityId, attemptId, linkExists),
          prepareLinkWrite(
            db,
            sql`UPDATE music_entity_links SET ${sql.join(assignments, sql`, `)}
              WHERE id = ${linkId} AND entity_type = ${entityType} AND entityId = ${entityId}
                AND (${winner})`,
          ),
        ])

        return (results[0]?.meta.changes ?? 0) > 0
      },
      catch: (e) =>
        new DatabaseError({
          message: `Failed to update link status: ${getErrorMessage(e)}`,
          operation: 'update',
          table: 'music_entity_links',
        }),
    })

    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select()
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, entityType),
              eq(musicEntityLinksTable.entityId, entityId),
              eq(musicEntityLinksTable.id, linkId),
            ),
          )
          .limit(1),
      catch: (e) =>
        new DatabaseError({
          message: `Failed to update link status: ${getErrorMessage(e)}`,
          operation: 'select',
          table: 'music_entity_links',
        }),
    })

    if (!applied) {
      if (rows.length === 0) return yield* requireOne(rows, 'MusicEntityLink', linkId)

      return yield* new DatabaseError({
        message: 'Failed to update link status: target revision unavailable',
        operation: 'update',
        table: 'music_entity_links',
      })
    }

    return yield* requireOne(rows, 'MusicEntityLink', linkId)
  }).pipe(
    Effect.withSpan('musicEntity.updateLinkStatus', {
      attributes: { entityType, entityId, linkId, status, verifiedBy },
    }),
  )

export const deleteLinkEffect = (entityType: MusicEntityType, entityId: string, linkId: string) =>
  Effect.gen(function* () {
    const db = yield* Database
    const attemptId = crypto.randomUUID()

    const linkExists = sql`EXISTS (SELECT 1 FROM music_entity_links
      WHERE id = ${linkId} AND entity_type = ${entityType} AND entityId = ${entityId})`

    const winner = sql`${linkParentWinner(entityType, entityId, attemptId)} AND (${linkExists})`

    const applied = yield* Effect.tryPromise({
      try: async () => {
        const results = await db.$client.batch([
          bumpLinkParent(db, entityType, entityId, attemptId, linkExists),
          prepareLinkWrite(
            db,
            sql`DELETE FROM music_entity_links
              WHERE id = ${linkId} AND entity_type = ${entityType} AND entityId = ${entityId}
                AND (${winner})`,
          ),
        ])

        return (results[0]?.meta.changes ?? 0) > 0
      },
      catch: (e) =>
        new DatabaseError({
          message: `Failed to delete link: ${getErrorMessage(e)}`,
          operation: 'delete',
          table: 'music_entity_links',
        }),
    })

    if (applied) return

    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: musicEntityLinksTable.id })
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, entityType),
              eq(musicEntityLinksTable.entityId, entityId),
              eq(musicEntityLinksTable.id, linkId),
            ),
          )
          .limit(1),
      catch: (e) =>
        new DatabaseError({
          message: `Failed to delete link: ${getErrorMessage(e)}`,
          operation: 'select',
          table: 'music_entity_links',
        }),
    })

    if (rows.length === 0) {
      yield* requireOne(rows, 'MusicEntityLink', linkId)

      return
    }

    yield* new DatabaseError({
      message: 'Failed to delete link: target revision unavailable',
      operation: 'delete',
      table: 'music_entity_links',
    })

    return
  }).pipe(
    Effect.withSpan('musicEntity.deleteLink', {
      attributes: { entityType, entityId, linkId },
    }),
  )
