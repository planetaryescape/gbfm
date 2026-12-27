import type { D1PreparedStatement } from '@cloudflare/workers-types'
import { type SQL, sql } from 'drizzle-orm'
import { Match } from 'effect'

import { musicParentCas, musicParentWinner } from '@/services/music-entity/guarded-statements'

import type { CatalogueDeleteTarget } from './contracts'

const tables = {
  artist: 'music_artists',
  album: 'music_albums',
  track: 'music_tracks',
  label: 'music_labels',
} as const

export interface CatalogueDeleteAttempt {
  readonly attemptId: string
  readonly fence: SQL
  readonly liveGuard: SQL
  readonly prepare: (statement: SQL) => D1PreparedStatement
  readonly assert: (predicate: SQL) => D1PreparedStatement
}

interface DeleteFanout {
  readonly table: string
  readonly selected: SQL
  readonly assignments: ReadonlyArray<SQL>
}

/** Dependents that must stay intact are explicit eligibility predicates, never
 * left to a foreign-key exception. Cascades intentionally owned by the schema
 * are limited to relationship memberships, recording credits under album/track,
 * artist name aliases, label creators, rejected/verified links and resolved
 * canonical source rows for the deleted target.
 */
export const catalogueDeleteBlockingDependencies = (target: CatalogueDeleteTarget): SQL =>
  Match.value(target.entityType).pipe(
    Match.when(
      'artist',
      () =>
        sql`NOT EXISTS (SELECT 1 FROM music_recording_credits WHERE artist_id=${target.entityId})`,
    ),
    Match.when(
      'album',
      () => sql`NOT EXISTS (SELECT 1 FROM post_music_references WHERE album_id=${target.entityId})`,
    ),
    Match.when(
      'track',
      () => sql`NOT EXISTS (SELECT 1 FROM post_music_references WHERE track_id=${target.entityId})`,
    ),
    Match.when(
      'label',
      () => sql`NOT EXISTS (SELECT 1 FROM releases WHERE labelId=${target.entityId})`,
    ),
    Match.exhaustive,
  )

/** Canonical source ownership cleanup never touches a resolving claim or a
 * source resolved to another target. Only resolved rows owned by this deleted
 * entity are removed, and their aliases cascade with those rows.
 */
export const canonicalSourceDeleteFence = (target: CatalogueDeleteTarget): SQL => sql`
  state='resolved' AND entity_type=${target.entityType} AND entity_id=${target.entityId}`

const deletionFanout = (target: CatalogueDeleteTarget): ReadonlyArray<DeleteFanout> => {
  const fanout: Array<DeleteFanout> = []
  const id = target.entityId

  if (target.entityType === 'artist') {
    for (const type of ['album', 'track'] as const) {
      const junction = sql.identifier(
        type === 'album' ? 'music_album_artists' : 'music_track_artists',
      )

      const parentColumn = sql.identifier(type === 'album' ? 'albumId' : 'trackId')
      fanout.push({
        table: tables[type],
        selected: sql`EXISTS (SELECT 1 FROM ${junction} c WHERE c.${parentColumn}=p.id AND c.artistId=${id})`,
        assignments: [
          sql`artistNames=(SELECT json_group_array(name) FROM (
          SELECT a.name FROM ${junction} c JOIN music_artists a ON a.id=c.artistId
          WHERE c.${parentColumn}=p.id AND c.artistId<>${id} ORDER BY c.displayOrder,c.artistId))`,
        ],
      })
    }
  }

  if (target.entityType === 'artist' || target.entityType === 'album') {
    const junction = sql.identifier(
      target.entityType === 'artist' ? 'music_label_artists' : 'music_label_albums',
    )

    const parentColumn = sql.identifier(target.entityType === 'artist' ? 'artist_id' : 'album_id')
    fanout.push({
      table: tables.label,
      selected: sql`EXISTS (SELECT 1 FROM ${junction} c WHERE c.label_id=p.id AND c.${parentColumn}=${id})`,
      assignments: [],
    })
  }

  if (target.entityType === 'album')
    fanout.push({
      table: tables.track,
      selected: sql`p.albumId=${id}`,
      assignments: [sql`albumId=NULL`],
    })

  if (target.entityType === 'track')
    fanout.push({
      table: 'music_playlists',
      selected: sql`EXISTS (SELECT 1 FROM music_playlist_tracks c WHERE c.playlistId=p.id AND c.trackId=${id})`,
      assignments: [],
    })

  if (target.entityType === 'label') {
    for (const type of ['artist', 'album'] as const) {
      const junction = sql.identifier(
        type === 'artist' ? 'music_label_artists' : 'music_label_albums',
      )

      const parentColumn = sql.identifier(type === 'artist' ? 'artist_id' : 'album_id')
      fanout.push({
        table: tables[type],
        selected: sql`EXISTS (SELECT 1 FROM ${junction} c WHERE c.${parentColumn}=p.id AND c.label_id=${id})`,
        assignments: [],
      })
    }
  }

  return fanout
}

export const catalogueDeleteStatements = (input: {
  readonly target: CatalogueDeleteTarget
  readonly expectedRevision: number
  readonly attempt: CatalogueDeleteAttempt
}) => {
  const { target, expectedRevision, attempt } = input
  const table = sql.identifier(tables[target.entityType])
  const fanout = deletionFanout(target)
  const winner = sql`(${attempt.fence}) AND (${attempt.liveGuard}) AND (${musicParentWinner(target, attempt.attemptId)})`

  const eligibility = sql.join(
    [
      catalogueDeleteBlockingDependencies(target),
      ...fanout.map(
        (parent) =>
          sql`NOT EXISTS (SELECT 1 FROM ${sql.identifier(parent.table)} p
            WHERE (${parent.selected}) AND p.revision>=${Number.MAX_SAFE_INTEGER})`,
      ),
    ],
    sql` AND `,
  )

  const statements: Array<D1PreparedStatement> = [
    attempt.prepare(
      musicParentCas({
        target,
        expectedRevision,
        changed: false,
        attemptId: attempt.attemptId,
        fence: attempt.fence,
        liveGuard: attempt.liveGuard,
        assignments: [],
        eligibility,
      }),
    ),
    ...fanout.map((parent) =>
      attempt.prepare(sql`UPDATE ${sql.identifier(parent.table)} AS p
        SET ${sql.join(
          [
            ...parent.assignments,
            sql`revision=CASE WHEN revision<${Number.MAX_SAFE_INTEGER} THEN revision+1 ELSE NULL END`,
            sql`last_operation_id=${attempt.attemptId}`,
          ],
          sql`, `,
        )} WHERE (${winner}) AND (${parent.selected})`),
    ),
    attempt.prepare(sql`DELETE FROM music_entity_links WHERE entity_type=${target.entityType}
      AND entityId=${target.entityId} AND (${winner})`),
    attempt.prepare(
      sql`DELETE FROM entity_labels WHERE entity_type=${target.entityType === 'label' ? 'musicLabel' : target.entityType}
      AND entity_id=${target.entityId} AND (${winner})`,
    ),
    ...(target.entityType === 'label'
      ? []
      : [
          attempt.prepare(sql`DELETE FROM music_source_identities
            WHERE (${canonicalSourceDeleteFence(target)}) AND (${winner})`),
        ]),
    attempt.assert(winner),
    attempt.prepare(sql`DELETE FROM ${table} WHERE id=${target.entityId} AND (${winner})`),
  ]

  const assertApplied = sql`(${attempt.fence}) AND (${attempt.liveGuard})
    AND NOT EXISTS (SELECT 1 FROM ${table} WHERE id=${target.entityId})
    AND NOT EXISTS (SELECT 1 FROM music_entity_links
      WHERE entity_type=${target.entityType} AND entityId=${target.entityId})
    AND NOT EXISTS (SELECT 1 FROM entity_labels
      WHERE entity_type=${target.entityType === 'label' ? 'musicLabel' : target.entityType}
        AND entity_id=${target.entityId})
    ${
      target.entityType === 'label'
        ? sql``
        : sql`AND NOT EXISTS (SELECT 1 FROM music_source_identities
            WHERE (${canonicalSourceDeleteFence(target)}))`
    }`

  return {
    statements,
    assertApplied,
    outcome: {
      result: null,
      revision: null,
      access: { ...target, deleted: true },
    },
  }
}
