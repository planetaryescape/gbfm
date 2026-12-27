import { sql } from 'drizzle-orm'
import { Clock, Effect, Result, Schema } from 'effect'

import { Database } from '@/db/layer'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { loadPlaylistEditSnapshot } from '@/services/music-entity/playlist-snapshot'
import { applyPlaylistCommandEffect } from '@/services/music-entity/playlist.service'

import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import { MusicUrlImport } from '../music-import/service'
import { McpOperationStore } from '../operations/store'
import {
  AddPlaylistTrackFromUrl,
  PlaylistRevision,
  PlaylistUrlAddResult,
  playlistCommandScopes,
} from './contracts'

const unavailable = (message = 'Playlist URL add unavailable.') =>
  new McpToolError({ code: 'unavailable', message })

const invalid = (message: string) => new McpToolError({ code: 'invalid_input', message })

const acceptedAccess = Schema.Struct({
  playlistId: Schema.NonEmptyString,
  expectedRevision: PlaylistRevision,
  canonicalUrl: Schema.NonEmptyString,
})

const acceptedOutcome = Schema.Struct({
  status: Schema.Literal('accepted'),
  playlistId: Schema.NonEmptyString,
  expectedRevision: PlaylistRevision,
  canonicalUrl: Schema.NonEmptyString,
})

export const addPlaylistTrackFromUrlEffect = Effect.fn('playlist.addTrackFromUrl')(function* (
  raw: typeof AddPlaylistTrackFromUrl.Type,
) {
  const db = yield* Database
  const authority = yield* CommandAuthority
  const store = yield* McpOperationStore
  const musicImport = yield* MusicUrlImport
  const runPromise = Effect.runPromiseWith(yield* Effect.context<Database>())

  const command = yield* Schema.decodeUnknownEffect(AddPlaylistTrackFromUrl, {
    onExcessProperty: 'error',
  })(raw).pipe(Effect.mapError(() => invalid('Invalid playlist URL add command.')))

  const source = yield* parseMusicSource(command.url, 'track').pipe(
    Effect.mapError(() => invalid('Playlist URL adds support track URLs only.')),
  )

  const scopes = playlistCommandScopes(command)
  const checkpoint = yield* authority.checkpoint(scopes)
  const now = yield* Clock.currentTimeMillis

  const normalizedInput = {
    operation: command.operation,
    playlistId: command.playlistId,
    expectedRevision: command.expectedRevision,
    url: source.canonicalUrl,
    expectedType: 'track',
    artworkDelivery: 'preserve',
  }

  const accepted = yield* Effect.tryPromise({
    try: (signal) =>
      store.execute({
        key: {
          actorId: checkpoint.actorId,
          clientId: checkpoint.clientId,
          resource: checkpoint.resource,
          operation: command.operation,
          requestId: command.requestId,
        },
        normalizedInput,
        now,
        authorize: async (outcome) => {
          const current = await runPromise(authority.checkpoint(scopes).pipe(Effect.result), {
            signal,
          })

          if (Result.isFailure(current)) {
            if (current.failure.code === 'access_denied') return false

            throw current.failure
          }

          if (
            current.success.actorId !== checkpoint.actorId ||
            current.success.clientId !== checkpoint.clientId ||
            current.success.resource !== checkpoint.resource
          )
            return false

          if (!outcome) return true

          const access = Schema.decodeUnknownResult(acceptedAccess)(outcome.access)

          if (
            !Result.isSuccess(access) ||
            access.success.playlistId !== command.playlistId ||
            access.success.expectedRevision !== command.expectedRevision ||
            access.success.canonicalUrl !== source.canonicalUrl
          )
            return false

          const exists = await db.get(
            sql`SELECT 1 FROM music_playlists WHERE id = ${command.playlistId}
              AND (${current.success.liveGuard})`,
          )

          return Boolean(exists)
        },
        prepare: async () => {
          const observed = await runPromise(
            Effect.gen(function* () {
              const row = yield* Effect.tryPromise({
                try: () =>
                  db.get(
                    sql`SELECT revision FROM music_playlists WHERE id = ${command.playlistId}`,
                  ),
                catch: () => unavailable('Playlist acceptance observation unavailable.'),
              })

              if (!row)
                return yield* new McpToolError({
                  code: 'not_found',
                  message: 'Playlist not found.',
                })

              return yield* Schema.decodeUnknownEffect(
                Schema.Struct({ revision: PlaylistRevision }),
              )(row).pipe(Effect.mapError(() => unavailable('Playlist state unavailable.')))
            }).pipe(Effect.result),
            { signal },
          )

          if (Result.isFailure(observed)) {
            const code = observed.failure.code

            return {
              status:
                code === 'conflict' || code === 'not_found' || code === 'invalid_input'
                  ? code
                  : 'unavailable',
            }
          }

          if (observed.success.revision !== command.expectedRevision) return { status: 'conflict' }

          return {
            status: 'ready',
            build: (ctx) => ({
              statements: [],
              assertApplied: sql`(${ctx.fence}) AND (${checkpoint.liveGuard})
                AND EXISTS (SELECT 1 FROM music_playlists
                  WHERE id = ${command.playlistId} AND revision = ${command.expectedRevision})`,
              outcome: {
                result: {
                  status: 'accepted',
                  playlistId: command.playlistId,
                  expectedRevision: command.expectedRevision,
                  canonicalUrl: source.canonicalUrl,
                },
                revision: command.expectedRevision,
                access: {
                  playlistId: command.playlistId,
                  expectedRevision: command.expectedRevision,
                  canonicalUrl: source.canonicalUrl,
                },
              },
            }),
          }
        },
      }),
    catch: () =>
      unavailable('Playlist URL add acceptance unavailable; retry the same requestId and input.'),
  })

  switch (accepted.status) {
    case 'applied':
    case 'replayed':
      break
    case 'conflict':
    case 'expired':
    case 'access_denied':
    case 'invalid_input':
    case 'unavailable':
    case 'not_found':
      return yield* new McpToolError({
        code: accepted.status,
        message: `Playlist URL add acceptance ${accepted.status}.`,
      })
    default: {
      const unreachable: never = accepted

      return unreachable
    }
  }

  const acceptedResult = yield* Schema.decodeUnknownEffect(acceptedOutcome)(
    accepted.outcome.result,
  ).pipe(Effect.mapError(() => unavailable('Playlist URL add acceptance unavailable.')))

  if (
    acceptedResult.playlistId !== command.playlistId ||
    acceptedResult.expectedRevision !== command.expectedRevision ||
    acceptedResult.canonicalUrl !== source.canonicalUrl
  )
    return yield* unavailable('Playlist URL add acceptance changed.')

  const importInput = {
    requestId: command.requestId,
    url: source.canonicalUrl,
    expectedType: 'track' as const,
    artworkDelivery: 'preserve' as const,
  }

  const existing = yield* musicImport.execute(importInput, 'status').pipe(Effect.result)

  const imported = yield* Effect.gen(function* () {
    if (Result.isSuccess(existing)) return existing.success

    if (existing.failure.code !== 'not_found') return yield* Effect.fail(existing.failure)

    const snapshot = yield* loadPlaylistEditSnapshot(command.playlistId).pipe(
      Effect.provideService(Database, db),
    )

    if (snapshot.revision !== command.expectedRevision)
      return yield* new McpToolError({
        code: 'conflict',
        message:
          'Playlist URL add was accepted, but the playlist revision changed before track import; no provider work was repeated or membership changed.',
      })

    return yield* musicImport.execute(importInput, 'import')
  })

  if (imported.catalogue.entityType !== 'track')
    return yield* invalid('Playlist URL adds support track URLs only.')

  yield* authority.checkpoint(scopes)

  const added = yield* applyPlaylistCommandEffect({
    operation: 'add_playlist_tracks',
    requestId: command.requestId,
    playlistId: command.playlistId,
    expectedRevision: command.expectedRevision,
    trackIds: [imported.catalogue.entityId],
  }).pipe(
    Effect.provideService(Database, db),
    Effect.provideService(McpOperationStore, store),
    Effect.provideService(CommandAuthority, authority),
    Effect.mapError((error) =>
      error.code === 'conflict'
        ? new McpToolError({
            code: 'conflict',
            message:
              'Playlist URL add was accepted; the catalogue track import may have committed, but playlist membership was not changed because the playlist changed. Retry only the identical requestId and input, or use a new requestId for a new playlist revision.',
          })
        : error,
    ),
  )

  yield* authority.checkpoint(scopes)

  return yield* Schema.decodeUnknownEffect(PlaylistUrlAddResult)({
    ...added,
    trackId: imported.catalogue.entityId,
    trackDisposition: imported.catalogue.disposition,
    importOperationId: imported.operationId,
    acceptanceOperationId: accepted.operationId,
    completion: 'completed',
  }).pipe(Effect.mapError(() => unavailable()))
})
