import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Context, Effect, Layer, Schema } from 'effect'

import { Database } from '@/db/layer'
import { loadFeaturedMix, saveFeaturedMix } from '@/services/featured-mix'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { FeaturedMixSelection, FeaturedMixSettingsResult, SetFeaturedMixResult } from './contracts'

const readScope: McpScope = 'featured:read'

const writeScope: McpScope = 'featured:write'

const MAX_RESULT_BYTES = 256 * 1024

const unavailable = (message = 'Featured mix settings unavailable.') =>
  new McpToolError({ code: 'unavailable', message })

const denied = () =>
  new McpToolError({ code: 'access_denied', message: 'Featured mix access denied.' })

const invalidChoice = () =>
  new McpToolError({ code: 'invalid_input', message: 'Choose a published mix.' })

const make = Effect.gen(function* () {
  const db = yield* Database
  const authorization = yield* McpAuthorization
  const config = yield* EditorialMcpConfig

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(config).pipe(
    Effect.mapError(() => unavailable()),
  )

  const authorize = (scope: McpScope) =>
    authorization
      .highTrust(scope)
      .pipe(
        Effect.mapError((error) =>
          error.code === 'access_denied'
            ? denied()
            : unavailable('Featured mix authorization unavailable.'),
        ),
      )

  const boundResult = <A>(value: A) =>
    new TextEncoder().encode(JSON.stringify(value)).byteLength > MAX_RESULT_BYTES
      ? Effect.fail(unavailable('Featured mix settings exceed the supported response budget.'))
      : Effect.succeed(value)

  const getFeaturedMix = Effect.fn('FeaturedMcp.getFeaturedMix')(function* () {
    yield* authorize(readScope)

    const settings = yield* loadFeaturedMix().pipe(
      Effect.provideService(Database, db),
      Effect.mapError(() => unavailable()),
    )

    const result = yield* Schema.decodeUnknownEffect(FeaturedMixSettingsResult)({
      endpoint,
      ...settings,
    }).pipe(Effect.mapError(() => unavailable()))

    return yield* boundResult(result)
  })

  const setFeaturedMix = Effect.fn('FeaturedMcp.setFeaturedMix')(function* (
    raw: typeof FeaturedMixSelection.Type,
  ) {
    yield* authorize(writeScope)

    const input = yield* Schema.decodeUnknownEffect(FeaturedMixSelection, {
      onExcessProperty: 'error',
    })(raw).pipe(
      Effect.mapError(
        () => new McpToolError({ code: 'invalid_input', message: 'Invalid featured mix input.' }),
      ),
    )

    yield* saveFeaturedMix(input.mixId).pipe(
      Effect.provideService(Database, db),
      Effect.catchTag('ValidationError', () => Effect.fail(invalidChoice())),
      Effect.catchTag('DatabaseError', () => Effect.fail(unavailable())),
    )

    return yield* Schema.decodeUnknownEffect(SetFeaturedMixResult)({
      endpoint,
      mixId: input.mixId,
    }).pipe(Effect.mapError(() => unavailable()))
  })

  return { getFeaturedMix, setFeaturedMix }
})

export class FeaturedMcpService extends Context.Service<
  FeaturedMcpService,
  Effect.Success<typeof make>
>()('gbfm/mcp/Featured') {}

export const FeaturedMcpServiceLayer = Layer.effect(FeaturedMcpService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
