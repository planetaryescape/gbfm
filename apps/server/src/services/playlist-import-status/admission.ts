import { type SQL, sql } from 'drizzle-orm'
import { Clock, Effect, Option, Result, Schema } from 'effect'

import { Database } from '@/db/layer'
import { McpActor } from '@/mcp/authorization'
import { CommandAuthority } from '@/mcp/command-authority'
import { McpToolError } from '@/mcp/contracts'
import type { JsonValue, OperationOutcome } from '@/mcp/operations/store'
import { McpOperationStore } from '@/mcp/operations/store'
import {
  PlaylistEnrichmentJob,
  PlaylistEnrichmentQueue,
} from '@/services/playlist-enrichment-queue'

import {
  decodePlaylistWorkerIdentity,
  playlistImportWorkerAcceptanceAssertion,
  playlistImportWorkerAcceptanceStatements,
} from './acceptance'
import { PlaylistAcceptedIntent } from './accepted-intent'

const operationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const playlistId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => !value.includes('\u0000')),
)

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const acceptedOutcome = Schema.Struct({
  status: Schema.Literal('accepted'),
  mode: Schema.Literals(['import', 'sync']),
  sourceKey: Schema.NonEmptyString.check(Schema.isMaxLength(300)),
  playlistId: Schema.NullOr(playlistId),
  playlistRevision: Schema.NullOr(count),
})

const providerScopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
] as const

export type PlaylistProviderAdmissionOperation = 'import_playlist_from_url' | 'sync_playlist_links'

export interface PlaylistProviderAdmissionResult {
  readonly operationId: string
  readonly status: 'accepted'
  readonly replayed: boolean
  readonly mode: 'import' | 'sync'
  readonly sourceKey: string
  readonly playlistId: string | null
  readonly playlistRevision: number | null
}

const fail = (code: McpToolError['code'], message: string) => new McpToolError({ code, message })

const failure = (code: McpToolError['code'], message: string) =>
  Effect.fail(new McpToolError({ code, message }))

const preparationCode = (
  code: McpToolError['code'],
): 'invalid_input' | 'conflict' | 'not_found' | 'unavailable' => {
  if (code === 'invalid_input' || code === 'conflict' || code === 'not_found') return code

  return 'unavailable'
}

/** Persist the immutable accepted provider command before any queue delivery or provider work.
 * One common receipt binds status, durable worker authority and exact normalized intent.
 * The caller supplies the wire-only normalized input and a lazy intent loader so replay
 * never repeats target observation or provider work. A still-importing replay may re-send
 * the queue link; terminal and enrichment states never re-enqueue.
 */
export const admitPlaylistProviderCommand = Effect.fn('playlist.admitProviderCommand')(
  function* (input: {
    readonly operation: PlaylistProviderAdmissionOperation
    readonly requestId: string
    readonly normalizedInput: JsonValue
    readonly prepareIntent: () => Effect.Effect<
      { readonly intent: PlaylistAcceptedIntent; readonly extraGuard?: SQL | undefined },
      McpToolError
    >
  }) {
    const actorOption = yield* Effect.serviceOption(McpActor)
    const authority = yield* CommandAuthority
    const store = yield* McpOperationStore
    const queue = yield* PlaylistEnrichmentQueue
    const db = yield* Database
    const services = yield* Effect.context()

    if (Option.isNone(actorOption))
      return yield* failure('access_denied', 'MCP actor authority is required.')

    const principal = actorOption.value

    if (principal.grantId === undefined || principal.sessionId === undefined)
      return yield* failure(
        'access_denied',
        'Verified grant and explicit session binding are required.',
      )

    const worker = {
      grantId: principal.grantId,
      scopes: principal.scopes,
      sessionId: principal.sessionId,
    }

    if (Option.isNone(decodePlaylistWorkerIdentity(worker)))
      return yield* failure('access_denied', 'Invalid playlist worker identity.')

    const first = yield* authority.checkpoint(providerScopes)

    if (first.actorId !== principal.userId || first.clientId !== principal.clientId)
      return yield* failure('access_denied', 'MCP authority does not match the principal.')

    const now = yield* Clock.currentTimeMillis
    const runPromise = Effect.runPromiseWith(services)

    const authorize = async (outcome?: OperationOutcome) => {
      const current = await runPromise(authority.checkpoint(providerScopes).pipe(Effect.result))

      if (Result.isFailure(current)) {
        if (current.failure.code === 'access_denied') return false

        throw new Error('Playlist provider authority unavailable')
      }

      if (
        current.success.actorId !== first.actorId ||
        current.success.clientId !== first.clientId ||
        current.success.resource !== first.resource
      )
        return false

      if (outcome === undefined) return true

      const saved = Schema.decodeUnknownOption(acceptedOutcome)(outcome.result)

      return Option.isSome(saved) && saved.value.status === 'accepted'
    }

    let preparedIntent: PlaylistAcceptedIntent | undefined
    let preparedGuard: SQL | undefined

    const result = yield* Effect.tryPromise({
      try: () =>
        store.execute({
          key: {
            actorId: first.actorId,
            clientId: first.clientId,
            resource: first.resource,
            operation: input.operation,
            requestId: input.requestId,
          },
          normalizedInput: input.normalizedInput,
          now,
          authorize,
          prepare: async () => {
            const loaded = await runPromise(input.prepareIntent().pipe(Effect.result))

            if (Result.isFailure(loaded)) return { status: preparationCode(loaded.failure.code) }

            const checked = await runPromise(
              Schema.decodeUnknownEffect(PlaylistAcceptedIntent)(loaded.success.intent).pipe(
                Effect.result,
              ),
            )

            if (Result.isFailure(checked)) return { status: 'invalid_input' }

            if (
              (input.operation === 'import_playlist_from_url' &&
                checked.success.mode !== 'import') ||
              (input.operation === 'sync_playlist_links' && checked.success.mode !== 'sync')
            )
              return { status: 'invalid_input' }

            preparedIntent = checked.success
            preparedGuard = loaded.success.extraGuard

            return {
              status: 'ready',
              build: (ctx) => {
                if (preparedIntent === undefined)
                  throw new Error('Playlist provider intent was not prepared')

                const intent = preparedIntent

                return {
                  statements: playlistImportWorkerAcceptanceStatements({
                    ctx,
                    authority: first,
                    worker,
                    intent,
                  }),
                  assertApplied: playlistImportWorkerAcceptanceAssertion({
                    ctx,
                    authority: first,
                    worker,
                    intent,
                    extraGuard: preparedGuard,
                  }),
                  outcome: {
                    result: {
                      status: 'accepted',
                      mode: intent.mode,
                      sourceKey: intent.sourceKey,
                      playlistId: intent.targetPlaylistId,
                      playlistRevision: intent.targetRevision,
                    },
                    revision: 0,
                    access: { operationId: ctx.operationId },
                  },
                }
              },
            }
          },
        }),
      catch: () =>
        fail('unavailable', 'Playlist provider acceptance unavailable; retry identical input.'),
    })

    if (result.status !== 'applied' && result.status !== 'replayed')
      return yield* failure(
        result.status === 'expired' ? 'expired' : result.status,
        `Playlist provider acceptance ${result.status}.`,
      )

    const outcome = yield* Schema.decodeUnknownEffect(acceptedOutcome)(result.outcome.result).pipe(
      Effect.mapError(() =>
        fail('unavailable', 'Playlist provider acceptance receipt is unavailable.'),
      ),
    )

    const replayed = result.status === 'replayed'
    let shouldEnqueue = !replayed

    if (replayed) {
      const rowResult = yield* Effect.tryPromise({
        try: () =>
          db.get(
            sql`SELECT phase FROM playlist_import_statuses WHERE operation_id=${result.operationId}`,
          ),
        catch: () =>
          fail('unavailable', 'Playlist provider status unavailable; retry identical input.'),
      }).pipe(Effect.result)

      if (Result.isFailure(rowResult)) return yield* Effect.fail(rowResult.failure)

      const decoded =
        rowResult.success === undefined
          ? Option.none<{ readonly phase: string }>()
          : Schema.decodeUnknownOption(Schema.Struct({ phase: Schema.String }))(rowResult.success)

      shouldEnqueue = Option.isSome(decoded) && decoded.value.phase === 'importing'
    }

    if (shouldEnqueue) {
      const jobBase = {
        reason: outcome.mode === 'import' ? ('after_import' as const) : ('manual' as const),
        operationId: result.operationId,
      }

      const job =
        outcome.playlistId === null
          ? PlaylistEnrichmentJob.make(jobBase)
          : PlaylistEnrichmentJob.make({ ...jobBase, playlistId: outcome.playlistId })

      const sent = yield* queue.enqueue(job).pipe(Effect.result)

      if (Result.isFailure(sent))
        return yield* failure(
          'unavailable',
          'Playlist provider acceptance was saved, but queue delivery is unavailable; retry identical input.',
        )
    }

    return yield* Schema.decodeUnknownEffect(
      Schema.Struct({
        operationId,
        status: Schema.Literal('accepted'),
        replayed: Schema.Boolean,
        mode: Schema.Literals(['import', 'sync']),
        sourceKey: Schema.NonEmptyString.check(Schema.isMaxLength(300)),
        playlistId: Schema.NullOr(playlistId),
        playlistRevision: Schema.NullOr(count),
      }),
    )({
      operationId: result.operationId,
      status: outcome.status,
      replayed,
      mode: outcome.mode,
      sourceKey: outcome.sourceKey,
      playlistId: outcome.playlistId,
      playlistRevision: outcome.playlistRevision,
    }).pipe(Effect.mapError(() => fail('unavailable', 'Playlist provider acceptance unavailable.')))
  },
)
