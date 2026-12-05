import { asc, eq } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import { musicPlaylistsTable, musicPlaylistTracksTable } from '@/db/music-entity.schema'
import { McpToolError } from '@/mcp/contracts'
import { PlaylistEditSnapshot } from '@/mcp/playlist-edit/contracts'

export const loadPlaylistEditSnapshot = Effect.fn('playlist.loadEditSnapshot')(function* (
  playlistId: string,
) {
  const db = yield* Database

  const [headers, memberships] = yield* Effect.tryPromise({
    try: () =>
      db.batch([
        db
          .select({
            id: musicPlaylistsTable.id,
            revision: musicPlaylistsTable.revision,
            title: musicPlaylistsTable.title,
            slug: musicPlaylistsTable.slug,
            description: musicPlaylistsTable.description,
            coverImageUrl: musicPlaylistsTable.coverImageUrl,
            publishedAt: musicPlaylistsTable.publishedAt,
          })
          .from(musicPlaylistsTable)
          .where(eq(musicPlaylistsTable.id, playlistId))
          .limit(1),
        db
          .select({
            trackId: musicPlaylistTracksTable.trackId,
            position: musicPlaylistTracksTable.position,
            addedAt: musicPlaylistTracksTable.addedAt,
          })
          .from(musicPlaylistTracksTable)
          .where(eq(musicPlaylistTracksTable.playlistId, playlistId))
          .orderBy(asc(musicPlaylistTracksTable.position), asc(musicPlaylistTracksTable.trackId))
          .limit(501),
      ]),
    catch: () =>
      new McpToolError({ code: 'unavailable', message: 'Playlist observation unavailable.' }),
  })

  const header = headers[0]

  if (!header) return yield* new McpToolError({ code: 'not_found', message: 'Playlist not found.' })

  if (memberships.length > 500)
    return yield* new McpToolError({
      code: 'invalid_input',
      message: 'Playlist editing supports at most 500 memberships.',
    })

  return yield* Schema.decodeUnknownEffect(PlaylistEditSnapshot)({
    playlistId: header.id,
    revision: header.revision,
    metadata: {
      title: header.title,
      slug: header.slug,
      description: header.description,
      coverImageUrl: header.coverImageUrl,
    },
    publishedAt: header.publishedAt?.getTime() ?? null,
    members: memberships.map((member) => ({ ...member, addedAt: member.addedAt.getTime() })),
  }).pipe(
    Effect.mapError(
      () => new McpToolError({ code: 'unavailable', message: 'Invalid stored playlist state.' }),
    ),
  )
})
