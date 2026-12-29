import { LINK_STATUS } from '@gbfm/core/status'
import { and, asc, eq, isNull } from 'drizzle-orm'
import { Effect } from 'effect'

import { Database } from '@/db/layer'
import {
  musicEntityLinksTable,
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

  const [headers, members, links] = yield* Effect.tryPromise({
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
            coverImageUrl: musicTracksTable.coverImageUrl,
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
        db
          .select({
            trackId: musicEntityLinksTable.entityId,
            platform: musicEntityLinksTable.platform,
            url: musicEntityLinksTable.url,
          })
          .from(musicEntityLinksTable)
          .innerJoin(
            musicPlaylistTracksTable,
            eq(musicPlaylistTracksTable.trackId, musicEntityLinksTable.entityId),
          )
          .innerJoin(
            musicPlaylistsTable,
            eq(musicPlaylistsTable.id, musicPlaylistTracksTable.playlistId),
          )
          .where(
            and(
              predicate,
              eq(musicEntityLinksTable.entityType, 'track'),
              eq(musicEntityLinksTable.status, LINK_STATUS.VERIFIED),
            ),
          )
          .orderBy(asc(musicEntityLinksTable.platform), asc(musicEntityLinksTable.url)),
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

  const linksByTrack = new Map<string, Array<{ platform: string; url: string }>>()

  for (const link of links) {
    const existing = linksByTrack.get(link.trackId) ?? []

    existing.push({ platform: link.platform, url: link.url })
    linksByTrack.set(link.trackId, existing)
  }

  return {
    revision: header.revision,
    tracks: members.map((member) => ({
      trackId: member.trackId,
      position: member.position,
      title: member.title,
      artistNames: member.artistNames,
      coverImageUrl: member.coverImageUrl,
      links: linksByTrack.get(member.trackId) ?? [],
    })),
  }
})
