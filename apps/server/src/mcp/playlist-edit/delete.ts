import { sql } from 'drizzle-orm'
import { Clock, Effect, Result, Schema } from 'effect'

import { Database } from '@/db/layer'
import { buildPlaylistDeleteStatements } from '@/services/music-entity/playlist.service'

import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import { McpOperationStore } from '../operations/store'
import {
  DeletePlaylist,
  PlaylistDeleteResult,
  PlaylistRevision,
  deletePlaylistScopes,
} from './contracts'

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Playlist delete unavailable.' })

const savedAccess = Schema.Struct({
  playlistId: Schema.NonEmptyString,
  deleted: Schema.Literal(true),
})

const storedResult = Schema.Struct({
  playlistId: Schema.NonEmptyString,
  deleted: Schema.Literal(true),
  revision: PlaylistRevision,
})

export const applyDeletePlaylistCommandEffect = Effect.fn('playlist.deleteCommand')(function* (
  raw: typeof DeletePlaylist.Type,
) {
  const db = yield* Database
  const authority = yield* CommandAuthority
  const store = yield* McpOperationStore
  const runPromise = Effect.runPromiseWith(yield* Effect.context<Database>())

  const command = yield* Schema.decodeUnknownEffect(DeletePlaylist, {
    onExcessProperty: 'error',
  })(raw).pipe(
    Effect.mapError(
      () =>
        new McpToolError({ code: 'invalid_input', message: 'Invalid playlist delete command.' }),
    ),
  )

  const checkpoint = yield* authority.checkpoint(deletePlaylistScopes)
  const now = yield* Clock.currentTimeMillis

  const result = yield* Effect.tryPromise({
    try: (signal) =>
      store.execute({
        key: {
          actorId: checkpoint.actorId,
          clientId: checkpoint.clientId,
          resource: checkpoint.resource,
          operation: command.operation,
          requestId: command.requestId,
        },
        normalizedInput: {
          operation: command.operation,
          playlistId: command.playlistId,
          expectedRevision: command.expectedRevision,
        },
        now,
        authorize: async (outcome) => {
          const current = await runPromise(
            authority.checkpoint(deletePlaylistScopes).pipe(Effect.result),
            {
              signal,
            },
          )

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

          const access = Schema.decodeUnknownResult(savedAccess)(outcome.access)

          return (
            Result.isSuccess(access) &&
            access.success.deleted &&
            access.success.playlistId === command.playlistId
          )
        },
        prepare: async () => {
          const observed = await runPromise(
            Effect.gen(function* () {
              const row = yield* Effect.tryPromise({
                try: () =>
                  db.get(
                    sql`SELECT revision FROM music_playlists WHERE id = ${command.playlistId}`,
                  ),
                catch: unavailable,
              })

              if (!row)
                return yield* new McpToolError({
                  code: 'not_found',
                  message: 'Playlist not found.',
                })

              return yield* Schema.decodeUnknownEffect(
                Schema.Struct({ revision: PlaylistRevision }),
              )(row).pipe(Effect.mapError(unavailable))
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

          if (observed.success.revision >= Number.MAX_SAFE_INTEGER)
            return { status: 'invalid_input' }

          const playlistId = command.playlistId
          const expectedRevision = command.expectedRevision
          const revision = expectedRevision + 1

          return {
            status: 'ready',
            build: (ctx) => {
              const plan = buildPlaylistDeleteStatements({
                playlistId,
                attemptId: ctx.attemptId,
                now,
                prepare: ctx.prepare,
                fence: ctx.fence,
                liveGuard: checkpoint.liveGuard,
                expectedRevision,
                assert: ctx.assert,
              })

              return {
                statements: plan.statements,
                assertApplied: plan.applied,
                outcome: {
                  result: { playlistId, deleted: true, revision },
                  revision,
                  access: { playlistId, deleted: true },
                },
              }
            },
          }
        },
      }),
    catch: () =>
      new McpToolError({
        code: 'unavailable',
        message: 'Playlist delete unavailable; retry the same request.',
      }),
  })

  switch (result.status) {
    case 'applied':
    case 'replayed': {
      const output = yield* Schema.decodeUnknownEffect(storedResult)(result.outcome.result).pipe(
        Effect.mapError(
          () =>
            new McpToolError({
              code: 'unavailable',
              message: 'Playlist delete receipt unavailable.',
            }),
        ),
      )

      return yield* Schema.decodeUnknownEffect(PlaylistDeleteResult)({
        ...output,
        operationId: result.operationId,
        replayed: result.status === 'replayed',
      }).pipe(Effect.mapError(unavailable))
    }

    case 'conflict':
    case 'expired':
    case 'access_denied':
    case 'invalid_input':
    case 'unavailable':
    case 'not_found':
      return yield* new McpToolError({
        code: result.status,
        message: `Playlist delete ${result.status}.`,
      })
    default: {
      const unreachable: never = result

      return unreachable
    }
  }
})
