import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import { observeCatalogueEntityForDelete } from '@/services/catalogue-delete/read'

import { McpToolError } from '../contracts'
import { requestCatalogueDeleteAuthority } from './authority'
import {
  catalogueDeleteScopes,
  GetCatalogueEntityForEditInput,
  GetCatalogueEntityForEditResult,
} from './contracts'

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Catalogue observation unavailable.' })

export const readCatalogueEntityForEditEffect = Effect.fn('CatalogueDelete.read')(function* (
  raw: Schema.Json,
) {
  const db = yield* Database
  const authority = yield* requestCatalogueDeleteAuthority()

  const input = yield* Schema.decodeUnknownEffect(GetCatalogueEntityForEditInput, {
    onExcessProperty: 'error',
  })(raw).pipe(
    Effect.mapError(
      () =>
        new McpToolError({
          code: 'invalid_input',
          message: 'Invalid catalogue read-for-edit target.',
        }),
    ),
  )

  const initial = yield* authority.checkpoint(catalogueDeleteScopes).pipe(
    Effect.mapError(
      (error) =>
        new McpToolError({
          code: error.code === 'access_denied' ? 'access_denied' : 'unavailable',
          message: 'Catalogue delete authorization required.',
        }),
    ),
  )

  const observed = yield* observeCatalogueEntityForDelete(input).pipe(
    Effect.provideService(Database, db),
    Effect.catchTags({
      ValidationError: () =>
        Effect.fail(
          new McpToolError({
            code: 'invalid_input',
            message: 'Invalid catalogue read-for-edit target.',
          }),
        ),
      NotFoundError: () =>
        Effect.fail(
          new McpToolError({ code: 'not_found', message: 'Catalogue entity not found.' }),
        ),
      DatabaseError: () =>
        Effect.fail(
          new McpToolError({ code: 'unavailable', message: 'Catalogue read unavailable.' }),
        ),
    }),
  )

  const final = yield* authority.checkpoint(catalogueDeleteScopes).pipe(
    Effect.mapError(
      (error) =>
        new McpToolError({
          code: error.code === 'access_denied' ? 'access_denied' : 'unavailable',
          message: 'Catalogue delete authorization changed.',
        }),
    ),
  )

  if (
    final.actorId !== initial.actorId ||
    final.clientId !== initial.clientId ||
    final.resource !== initial.resource
  )
    return yield* new McpToolError({
      code: 'access_denied',
      message: 'Catalogue delete authority changed.',
    })

  return yield* Schema.decodeUnknownEffect(GetCatalogueEntityForEditResult)(observed).pipe(
    Effect.mapError(unavailable),
  )
})
