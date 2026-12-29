import { and, asc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'

import { Database } from '@/db/layer'
import {
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { DatabaseError, ValidationError } from '@/errors'

export const getCanvasPlaylistSnapshot = Effect.fn('playlist.canvasSnapshot')(function* (
  playlistId: string,
) {
  const db = yield* Database

  const predicate = and(
    eq(musicPlaylistsTable.id, playlistId),
    isNull(musicPlaylistsTable.publishedAt),
  )

  const [headers, members] = yield* Effect.tryPromise({
    try: () =>
      db.batch([
        db
          .select({ revision: musicPlaylistsTable.revision })
          .from(musicPlaylistsTable)
          .where(predicate)
          .limit(1),
        db
          .select({
            trackId: musicPlaylistTracksTable.trackId,
            position: musicPlaylistTracksTable.position,
            title: musicTracksTable.title,
            artistNames: musicTracksTable.artistNames,
          })
          .from(musicPlaylistTracksTable)
          .innerJoin(
            musicPlaylistsTable,
            eq(musicPlaylistsTable.id, musicPlaylistTracksTable.playlistId),
          )
          .innerJoin(musicTracksTable, eq(musicTracksTable.id, musicPlaylistTracksTable.trackId))
          .where(predicate)
          .orderBy(asc(musicPlaylistTracksTable.position), asc(musicPlaylistTracksTable.trackId))
          .limit(101),
      ]),
    catch: () =>
      new DatabaseError({
        message: 'Could not read canvas playlist',
        operation: 'select',
        table: 'music_playlists',
      }),
  })

  const header = headers[0]

  if (!header) return undefined

  if (members.length > 100)
    return yield* new ValidationError({
      message: 'Complete playlist snapshot supports at most 100 memberships.',
    })

  return { revision: header.revision, tracks: members }
})
