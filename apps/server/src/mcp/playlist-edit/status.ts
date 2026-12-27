import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import { makePlaylistImportStatusService } from '@/services/playlist-import-status/service'

import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import {
  PlaylistImportStatusInput,
  PlaylistImportStatusResult,
  playlistImportStatusScopes,
} from './contracts'

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist import status unavailable.' })

export const readPlaylistImportStatusEffect = Effect.fn('playlist.readImportStatus')(function* (
  raw: typeof PlaylistImportStatusInput.Type,
) {
  const db = yield* Database
  const authority = yield* CommandAuthority

  const input = yield* Schema.decodeUnknownEffect(PlaylistImportStatusInput, {
    onExcessProperty: 'error',
  })(raw).pipe(
    Effect.mapError(
      () =>
        new McpToolError({
          code: 'invalid_input',
          message: 'Invalid playlist import status input.',
        }),
    ),
  )

  yield* authority.checkpoint(playlistImportStatusScopes)

  const status = yield* makePlaylistImportStatusService.pipe(
    Effect.provideService(Database, db),
    Effect.provideService(CommandAuthority, authority),
  )

  const result = yield* status.read(input)
  yield* authority.checkpoint(playlistImportStatusScopes)

  return yield* Schema.decodeUnknownEffect(PlaylistImportStatusResult)(result).pipe(
    Effect.mapError(unavailable),
  )
})
