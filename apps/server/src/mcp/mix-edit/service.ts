import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Clock, Context, Effect, Layer, Option, Result, Schema } from 'effect'

import { AudioService } from '@/services/audio.service'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { EndpointIdentity, McpToolError } from '../contracts'
import { checkCreatorResponse, requireCreatorWire } from '../creator/wire'
import { EditorialMcpConfig } from '../editorial'
import { McpOperationStore } from '../operations/store'
import { MAX_MCP_RESPONSE_BYTES } from '../wire-response'
import {
  GetMixForEditInput,
  MixForEditResult,
  UpdateMixContentInput,
  UpdateMixContentResult,
} from './contracts'

const readScopes: ReadonlyArray<McpScope> = ['creator:read']

const writeScopes: ReadonlyArray<McpScope> = ['creator:read', 'creator:write']

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Mix edit unavailable. Retry only an identical request.',
  })

const invalid = () =>
  new McpToolError({
    code: 'invalid_input',
    message: 'Invalid mix edit input or content.',
  })

const denied = () =>
  new McpToolError({
    code: 'access_denied',
    message: 'Mix edit access denied.',
  })

const notFound = () =>
  new McpToolError({
    code: 'not_found',
    message: 'Mix not found.',
  })

const make = Effect.gen(function* () {
  const audio = yield* AudioService
  const authorization = yield* McpAuthorization
  const operations = yield* McpOperationStore

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(
    yield* EditorialMcpConfig,
  ).pipe(Effect.mapError(unavailable))

  const requireScopes = (scopes: ReadonlyArray<McpScope>) =>
    authorization
      .requireScopes(scopes)
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

  const get = Effect.fn('MixEdit.getForEdit')(function* (raw: typeof GetMixForEditInput.Type) {
    yield* requireCreatorWire

    const input = yield* Schema.decodeUnknownEffect(GetMixForEditInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const actor = yield* requireScopes(readScopes)
    const authorityOption = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authorityOption)) return yield* denied()
    const authority = authorityOption.value
    const initial = yield* authority.checkpoint(readScopes)

    if (initial.actorId !== actor.userId) return yield* denied()

    const mix = yield* (
      input.id !== undefined
        ? audio.getByIdForEdit('mix', input.id, actor.userId, actor.role)
        : audio.getBySlugForEdit('mix', input.slug ?? '', actor.userId, actor.role)
    ).pipe(
      Effect.catchTags({
        NotFoundError: () => Effect.fail(notFound()),
        UnauthorizedError: () => Effect.fail(denied()),
        DatabaseError: () => Effect.fail(unavailable()),
      }),
    )

    const finalCheckpoint = yield* authority.checkpoint(readScopes)

    if (finalCheckpoint.actorId !== actor.userId) return yield* denied()

    return yield* Schema.decodeUnknownEffect(MixForEditResult)({
      endpoint,
      mix: {
        id: mix.id,
        slug: mix.slug,
        title: mix.title,
        content: mix.content,
        draft: mix.draft,
        revision: mix.revision,
      },
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))
  })

  const updateContent = Effect.fn('MixEdit.updateContent')(function* (
    raw: typeof UpdateMixContentInput.Type,
  ) {
    const wire = yield* requireCreatorWire

    const input = yield* Schema.decodeUnknownEffect(UpdateMixContentInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    if (new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_MCP_RESPONSE_BYTES)
      return yield* invalid()

    const actor = yield* requireScopes(writeScopes)
    const authorityOption = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authorityOption)) return yield* denied()
    const authority = authorityOption.value
    const initial = yield* authority.checkpoint(writeScopes)

    if (initial.actorId !== actor.userId) return yield* denied()

    const now = yield* Clock.currentTimeMillis
    const run = Effect.runPromiseWith(yield* Effect.context())

    const target = input.id !== undefined ? { id: input.id } : { slug: input.slug ?? '' }

    const normalizedInput =
      input.id !== undefined
        ? {
            requestId: input.requestId,
            id: input.id,
            expectedRevision: input.expectedRevision,
            content: input.content,
          }
        : {
            requestId: input.requestId,
            slug: input.slug ?? '',
            expectedRevision: input.expectedRevision,
            content: input.content,
          }

    const result = yield* audio
      .updateContentOperation('mix', target, actor.userId, input.content, input.expectedRevision, {
        store: operations,
        key: {
          actorId: initial.actorId,
          clientId: initial.clientId,
          resource: initial.resource,
          operation: 'update_mix_content',
          requestId: input.requestId,
        },
        normalizedInput,
        now,
        authorize: async () => {
          const checkedActor = await run(Effect.result(requireScopes(writeScopes)))

          if (Result.isFailure(checkedActor)) {
            if (checkedActor.failure.code === 'access_denied') return { allowed: false }
            throw checkedActor.failure
          }

          const checkpoint = await run(Effect.result(authority.checkpoint(writeScopes)))

          if (Result.isFailure(checkpoint)) {
            if (checkpoint.failure.code === 'access_denied') return { allowed: false }
            throw checkpoint.failure
          }

          if (
            checkedActor.success.userId !== initial.actorId ||
            checkpoint.success.actorId !== initial.actorId ||
            checkpoint.success.clientId !== initial.clientId ||
            checkpoint.success.resource !== initial.resource
          )
            return { allowed: false }

          return {
            allowed: true,
            role: checkedActor.success.role,
            liveGuard: checkpoint.success.liveGuard,
          }
        },
        verifyResultFits: (mix) =>
          wire.successBytes({
            endpoint,
            status: 'applied',
            replayed: false,
            mix,
          }) <= MAX_MCP_RESPONSE_BYTES,
      })
      .pipe(Effect.mapError(unavailable))

    if (result.status !== 'applied' && result.status !== 'replayed')
      return yield* new McpToolError({
        code: result.status,
        message: 'Mix content update not applied.',
      })

    return yield* Schema.decodeUnknownEffect(UpdateMixContentResult)({
      endpoint,
      status: 'applied',
      replayed: result.status === 'replayed',
      mix: result.outcome.result,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))
  })

  return { get, updateContent }
})

export class MixEditService extends Context.Service<MixEditService, Effect.Success<typeof make>>()(
  'gbfm/mcp/MixEdit',
) {}

export const MixEditServiceLayer = Layer.effect(MixEditService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
