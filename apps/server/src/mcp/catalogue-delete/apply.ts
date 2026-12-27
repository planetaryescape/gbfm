import { Clock, Effect, Match, Schema } from 'effect'

import { Database } from '@/db/layer'
import type { CatalogueDeleteTarget } from '@/services/catalogue-delete/contracts'
import { deleteCatalogueEntity } from '@/services/catalogue-delete/service'
import {
  MusicWriteError,
  MusicWriteStoredOutcome,
  MusicWriteStoreResult,
  type MusicWriteRequest,
} from '@/services/music-entity/write-intent'

import { McpToolError } from '../contracts'
import { McpOperationStore } from '../operations/store'
import { requestCatalogueDeleteAuthority } from './authority'
import {
  catalogueDeleteScopes,
  DeleteCatalogueEntityInput,
  DeleteCatalogueEntityResult,
} from './contracts'

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Catalogue deletion unavailable; retry the identical request.',
  })

const StoredDeleteAccess = Schema.Struct({
  entityType: Schema.Literals(['artist', 'album', 'track', 'label']),
  entityId: Schema.String,
  deleted: Schema.Literal(true),
})

export const applyCatalogueDeleteCommandEffect = Effect.fn('CatalogueDelete.apply')(function* (
  entityType: CatalogueDeleteTarget['entityType'],
  raw: Schema.Json,
) {
  const db = yield* Database
  const authority = yield* requestCatalogueDeleteAuthority()
  const store = yield* McpOperationStore

  const input = yield* Schema.decodeUnknownEffect(DeleteCatalogueEntityInput, {
    onExcessProperty: 'error',
  })(raw).pipe(
    Effect.mapError(
      () =>
        new McpToolError({
          code: 'invalid_input',
          message: 'Invalid catalogue deletion command.',
        }),
    ),
  )

  const target: CatalogueDeleteTarget = { entityType, entityId: input.entityId }

  const write: MusicWriteRequest = {
    intent: { requestId: input.requestId, expectedRevision: input.expectedRevision },
    references: [],
    context: {
      now: yield* Clock.currentTimeMillis,
      checkpoint: authority.checkpoint(catalogueDeleteScopes).pipe(
        Effect.mapError(
          (error) =>
            new MusicWriteError({
              code: error.code === 'access_denied' ? 'access_denied' : 'unavailable',
              message: 'Catalogue deletion authorization failed.',
            }),
        ),
      ),
      execute: async (request) => {
        const executed = await store.execute({
          ...request,
          authorize: async (outcome) =>
            request.authorize(
              outcome === undefined
                ? undefined
                : await Schema.decodeUnknownPromise(MusicWriteStoredOutcome)(outcome),
            ),
        })

        return await Schema.decodeUnknownPromise(MusicWriteStoreResult)(executed)
      },
    },
  }

  const result = yield* deleteCatalogueEntity(target, write).pipe(
    Effect.provideService(Database, db),
    Effect.catchTag('MusicWriteError', (error) =>
      Effect.fail(new McpToolError({ code: error.code, message: error.message })),
    ),
  )

  const access = yield* Schema.decodeUnknownEffect(StoredDeleteAccess)(result.outcome.access).pipe(
    Effect.mapError(unavailable),
  )

  const replayed = Match.value(result.status).pipe(
    Match.when('applied', () => false),
    Match.when('replayed', () => true),
    Match.exhaustive,
  )

  return yield* Schema.decodeUnknownEffect(DeleteCatalogueEntityResult)({
    ...access,
    operationId: result.operationId,
    replayed,
  }).pipe(Effect.mapError(unavailable))
})
