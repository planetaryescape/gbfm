import type { McpScope } from '@gbfm/core/editorial-mcp'
import type { SQL } from 'drizzle-orm'
import { Clock, Context, Effect, Layer, Match, Option, Result, Schema } from 'effect'

import type { DatabaseError, S3Error } from '@/errors'
import type { OperationKey, OperationOutcome, OperationResult } from '@/mcp/operations/store'
import { ConfigService } from '@/services/config.service'
import {
  creatorUploadUrl,
  pendingUploadAssetApplied,
  pendingUploadAssetInsert,
  resolveStagedUpload,
  StagedUploadReceipt,
  type CreatorUploadAsset,
} from '@/services/creator-command/media-assets'
import {
  ReleaseOperationSummary,
  type ReleaseAuthoringOperationOptions,
} from '@/services/release-command/operation'
import type {
  ReleaseArtworkReplacement,
  ReleaseMetadataPatch,
} from '@/services/release-command/release-authoring'
import { ReleaseService } from '@/services/release.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import {
  PRESIGNED_IMAGE_URL_EXPIRY_SECONDS,
  PENDING_ASSET_EXPIRY_SECONDS,
  buildImageObjectKey,
} from '@/services/upload-policy'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { EndpointIdentity, McpToolError } from '../contracts'
import { checkCreatorResponse, creatorResultFits, requireCreatorWire } from '../creator/wire'
import { EditorialMcpConfig } from '../editorial'
import { McpOperationStore, type JsonValue } from '../operations/store'
import { MAX_MCP_RESPONSE_BYTES, type McpWireResponse } from '../wire-response'
import {
  CreateReleaseInput,
  DeleteReleaseInput,
  GetReleaseForEditInput,
  PrepareReleaseArtworkUploadInput,
  PreparedReleaseArtworkUpload,
  PublishReleaseInput,
  ReleaseCommandResult,
  ReleaseForEditResult,
  ReplaceReleaseArtworkInput,
  UnpublishReleaseInput,
  UpdateReleaseMetadataInput,
} from './contracts'

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Release authoring unavailable; retry only the identical request.',
  })

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid release authoring input.' })

const denied = () =>
  new McpToolError({ code: 'access_denied', message: 'Release authoring access denied.' })

interface ReleaseAccess {
  readonly actor: { readonly userId: string; readonly role: string }
  readonly authorize: (
    outcome?: OperationOutcome,
  ) => Promise<
    | { readonly allowed: true; readonly role: string; readonly liveGuard: SQL }
    | { readonly allowed: false }
  >
  readonly guard: () => SQL
  readonly key: (operation: string, requestId: string) => OperationKey
}

type ReleaseTarget = { readonly id: string } | { readonly slug: string }

const toJsonValue = (value: JsonValue): JsonValue =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(JSON.stringify(value))

const toReleaseTarget = (target: ReleaseTarget) =>
  'id' in target ? { id: target.id } : { slug: target.slug }

const uploadFailure = (status: 'not_found' | 'invalid_input' | 'unavailable') =>
  new McpToolError({
    code: status,
    message: Match.value(status).pipe(
      Match.when('not_found', () => 'Upload receipt not found.'),
      Match.when('unavailable', () => 'Upload lookup unavailable.'),
      Match.orElse(() => 'Upload receipt is invalid or incomplete.'),
    ),
  })

const make = Effect.gen(function* () {
  const authorization = yield* McpAuthorization
  const operations = yield* McpOperationStore
  const storage = yield* ObjectStoreClient
  const config = yield* ConfigService
  const release = yield* ReleaseService

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(
    yield* EditorialMcpConfig,
  ).pipe(Effect.mapError(unavailable))

  const requireScopes = (scopes: ReadonlyArray<McpScope>) =>
    authorization
      .requireScopes(scopes)
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

  const accessFor = Effect.fn('ReleaseEdit.access')(function* (scopes: ReadonlyArray<McpScope>) {
    const actor = yield* requireScopes(scopes)
    const authorityOption = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authorityOption)) return yield* denied()
    const authority = authorityOption.value

    const initial = yield* authority
      .checkpoint(scopes)
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

    if (initial.actorId !== actor.userId) return yield* denied()

    const run = Effect.runPromiseWith(yield* Effect.context())
    let clock = initial

    const authorize = async (_outcome?: OperationOutcome) => {
      const checkedActor = await run(Effect.result(requireScopes(scopes)))

      if (Result.isFailure(checkedActor)) {
        if (checkedActor.failure.code === 'access_denied') return { allowed: false as const }
        throw checkedActor.failure
      }

      const checkpoint = await run(Effect.result(authority.checkpoint(scopes)))

      if (Result.isFailure(checkpoint)) {
        if (checkpoint.failure.code === 'access_denied') return { allowed: false as const }
        throw checkpoint.failure
      }

      clock = checkpoint.success

      if (
        checkedActor.success.userId !== initial.actorId ||
        checkpoint.success.actorId !== initial.actorId ||
        checkpoint.success.clientId !== initial.clientId ||
        checkpoint.success.resource !== initial.resource
      )
        return { allowed: false as const }

      return {
        allowed: true as const,
        role: checkedActor.success.role,
        liveGuard: checkpoint.success.liveGuard,
      }
    }

    const key = (operation: string, requestId: string): OperationKey => ({
      actorId: initial.actorId,
      clientId: initial.clientId,
      resource: initial.resource,
      operation,
      requestId,
    })

    return {
      actor,
      authorize,
      guard: () => clock.liveGuard,
      key,
    } satisfies ReleaseAccess
  })

  const boundedInput = (input: JsonValue) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_MCP_RESPONSE_BYTES
      ? invalid()
      : undefined

  const finishCommand = (result: OperationResult) =>
    Effect.gen(function* () {
      if (result.status !== 'applied' && result.status !== 'replayed')
        return yield* new McpToolError({
          code: result.status,
          message: `Release authoring ${result.status}.`,
        })

      const summary = yield* Schema.decodeUnknownEffect(ReleaseOperationSummary)(
        result.outcome.result,
      ).pipe(Effect.mapError(unavailable))

      return yield* Schema.decodeUnknownEffect(ReleaseCommandResult)({
        endpoint,
        status: 'applied',
        replayed: result.status === 'replayed',
        target: {
          kind: 'release',
          targetId: summary.id,
          revision: summary.revision,
          state: summary.state,
        },
      }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))
    })

  const operationOptionsFor = (options: {
    readonly wire: McpWireResponse['Service']
    readonly access: ReleaseAccess
    readonly operation: string
    readonly requestId: string
    readonly input: JsonValue
    readonly now: number
  }) =>
    ({
      store: operations,
      key: options.access.key(options.operation, options.requestId),
      normalizedInput: toJsonValue(options.input),
      now: options.now,
      authorize: options.access.authorize,
      verifyResultFits: (summary) =>
        creatorResultFits(options.wire, endpoint, {
          kind: 'release',
          targetId: summary.id,
          revision: summary.revision,
          state: summary.state,
        }),
    }) satisfies ReleaseAuthoringOperationOptions

  const executeAuthoringCommand = (options: {
    readonly operation: string
    readonly requestId: string
    readonly input: JsonValue
    readonly scopes: ReadonlyArray<McpScope>
    readonly execute: (context: {
      readonly access: ReleaseAccess
      readonly operationOptions: ReleaseAuthoringOperationOptions
    }) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  }) =>
    Effect.gen(function* () {
      const wire = yield* requireCreatorWire

      if (boundedInput(options.input)) return yield* invalid()

      const access = yield* accessFor(options.scopes)
      const now = yield* Clock.currentTimeMillis

      const operationOptions = operationOptionsFor({
        wire,
        access,
        operation: options.operation,
        requestId: options.requestId,
        input: options.input,
        now,
      })

      const result = yield* options
        .execute({ access, operationOptions })
        .pipe(Effect.mapError(() => unavailable()))

      return yield* finishCommand(result)
    })

  const resolveUpload = (options: {
    readonly access: ReleaseAccess
    readonly now: number
    readonly requestId: string
    readonly preparedInput: JsonValue
  }) =>
    Effect.promise(() =>
      resolveStagedUpload({
        operations,
        store: storage,
        key: options.access.key('prepare_release_artwork_upload', options.requestId),
        normalizedInput: toJsonValue(options.preparedInput),
        now: options.now,
        authorize: async (outcome) => (await options.access.authorize(outcome)).allowed,
      }),
    )

  const uploadAsset = (receipt: StagedUploadReceipt, assetType: 'image'): CreatorUploadAsset => ({
    assetId: receipt.assetId,
    key: receipt.key,
    bucket: receipt.bucket,
    expectedSize: receipt.fileSize,
    assetType,
  })

  const createRelease = Effect.fn('ReleaseEdit.create')(function* (
    raw: typeof CreateReleaseInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(CreateReleaseInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    return yield* executeAuthoringCommand({
      operation: 'create_release',
      requestId: input.requestId,
      input,
      scopes: ['creator:write'],
      execute: ({ access, operationOptions }) =>
        release.createOperation(
          {
            title: input.title,
            ...(input.slug === undefined ? undefined : { slug: input.slug }),
            ...(input.description === undefined ? undefined : { description: input.description }),
            content: input.content,
            labelId: input.labelId,
            releaseDate: new Date(input.releaseDate),
            ...(input.tags === undefined ? undefined : { tags: input.tags }),
            ...(input.streamingLinks === undefined
              ? undefined
              : { streamingLinks: input.streamingLinks }),
          },
          access.actor.userId,
          operationOptions,
        ),
    })
  })

  const getReleaseForEdit = Effect.fn('ReleaseEdit.get')(function* (
    raw: typeof GetReleaseForEditInput.Type,
  ) {
    yield* requireCreatorWire

    const input = yield* Schema.decodeUnknownEffect(GetReleaseForEditInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    if (boundedInput(input)) return yield* invalid()

    const actor = yield* requireScopes(['creator:read'])
    const authorityOption = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authorityOption)) return yield* denied()
    const authority = authorityOption.value

    const initial = yield* authority
      .checkpoint(['creator:read'])
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

    if (initial.actorId !== actor.userId) return yield* denied()

    const target = toReleaseTarget(input.target)

    const selected = yield* (
      'id' in target
        ? release.getByIdForEdit(target.id, actor.userId, actor.role)
        : release.getBySlugForEdit(target.slug, actor.userId, actor.role)
    ).pipe(
      Effect.catchTags({
        NotFoundError: () =>
          Effect.fail(new McpToolError({ code: 'not_found', message: 'Release not found.' })),
        UnauthorizedError: () =>
          Effect.fail(
            new McpToolError({ code: 'access_denied', message: 'Release access denied.' }),
          ),
        DatabaseError: () => Effect.fail(unavailable()),
      }),
    )

    const finalCheckpoint = yield* authority
      .checkpoint(['creator:read'])
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

    if (finalCheckpoint.actorId !== actor.userId) return yield* denied()

    const result = yield* Schema.decodeUnknownEffect(ReleaseForEditResult)({
      endpoint,
      release: {
        id: selected.id,
        slug: selected.slug,
        title: selected.title,
        description: selected.description,
        content: selected.content,
        draft: selected.draft,
        revision: selected.revision,
        tags: selected.tags ?? [],
        labelId: selected.labelId,
        releaseDate: selected.releaseDate ? selected.releaseDate.toISOString() : null,
        streamingLinks: selected.streamingLinks ?? null,
        thumbnailUrl: selected.thumbnailUrl,
        createdAt: selected.createdAt.toISOString(),
        updatedAt: selected.updatedAt.toISOString(),
      },
    }).pipe(Effect.mapError(unavailable))

    return yield* checkCreatorResponse(result)
  })

  const updateReleaseMetadata = Effect.fn('ReleaseEdit.updateMetadata')(function* (
    raw: typeof UpdateReleaseMetadataInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(UpdateReleaseMetadataInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const patch: ReleaseMetadataPatch = {
      ...(input.title === undefined ? undefined : { title: input.title }),
      ...(input.description === undefined ? undefined : { description: input.description }),
      ...(input.slug === undefined ? undefined : { slug: input.slug }),
      ...(input.content === undefined ? undefined : { content: input.content }),
      ...(input.tags === undefined ? undefined : { tags: input.tags }),
      ...(input.labelId === undefined ? undefined : { labelId: input.labelId }),
      ...(input.releaseDate === undefined
        ? undefined
        : { releaseDate: new Date(input.releaseDate) }),
      ...(input.streamingLinks === undefined
        ? undefined
        : { streamingLinks: input.streamingLinks }),
    }

    return yield* executeAuthoringCommand({
      operation: 'update_release_metadata',
      requestId: input.requestId,
      input,
      scopes: ['creator:read', 'creator:write'],
      execute: ({ access, operationOptions }) =>
        release.updateMetadataOperation(
          toReleaseTarget(input.target),
          access.actor.userId,
          patch,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const publishRelease = Effect.fn('ReleaseEdit.publish')(function* (
    raw: typeof PublishReleaseInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(PublishReleaseInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    return yield* executeAuthoringCommand({
      operation: 'publish_release',
      requestId: input.requestId,
      input,
      scopes: ['creator:write', 'content:publish'],
      execute: ({ access, operationOptions }) =>
        release.publishOperation(
          toReleaseTarget(input.target),
          access.actor.userId,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const unpublishRelease = Effect.fn('ReleaseEdit.unpublish')(function* (
    raw: typeof UnpublishReleaseInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(UnpublishReleaseInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    return yield* executeAuthoringCommand({
      operation: 'unpublish_release',
      requestId: input.requestId,
      input,
      scopes: ['creator:write', 'content:publish'],
      execute: ({ access, operationOptions }) =>
        release.unpublishOperation(
          toReleaseTarget(input.target),
          access.actor.userId,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const deleteRelease = Effect.fn('ReleaseEdit.delete')(function* (
    raw: typeof DeleteReleaseInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(DeleteReleaseInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    return yield* executeAuthoringCommand({
      operation: 'delete_release',
      requestId: input.requestId,
      input,
      scopes: ['creator:write', 'content:delete'],
      execute: ({ access, operationOptions }) =>
        release.deleteOperation(
          toReleaseTarget(input.target),
          access.actor.userId,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const prepareReleaseArtworkUpload = Effect.fn('ReleaseEdit.prepareArtwork')(function* (
    raw: typeof PrepareReleaseArtworkUploadInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(PrepareReleaseArtworkUploadInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    yield* requireCreatorWire

    if (boundedInput(input)) return yield* invalid()

    const access = yield* accessFor(['creator:write', 'assets:upload'])
    const now = yield* Clock.currentTimeMillis
    const assetId = crypto.randomUUID()
    const key = buildImageObjectKey(access.actor.userId, input.fileName, assetId)
    const bucket = config.buckets.userContent

    const receipt: StagedUploadReceipt = {
      assetId,
      key,
      bucket,
      fileSize: input.fileSize,
      expiresAt: now + PRESIGNED_IMAGE_URL_EXPIRY_SECONDS * 1000,
    }

    const sign = (upload: StagedUploadReceipt, expiresInSeconds: number) =>
      Effect.tryPromise({
        try: () =>
          storage.presignPutObject({
            bucketName: upload.bucket,
            key: upload.key,
            contentType: input.contentType,
            expiresInSeconds,
            integrity: {
              contentMd5: input.contentMd5,
              fileSize: upload.fileSize,
              receipt: upload.assetId,
            },
          }),
        catch: unavailable,
      })

    const uploadUrl = yield* sign(receipt, PRESIGNED_IMAGE_URL_EXPIRY_SECONDS)

    const responseFor = (upload: StagedUploadReceipt, signedUrl: string) =>
      Schema.decodeUnknownEffect(PreparedReleaseArtworkUpload)({
        endpoint,
        upload: {
          ...upload,
          requestId: input.requestId,
          uploadUrl: signedUrl,
          publicUrl: creatorUploadUrl(config, upload.key),
          headers: {
            'content-type': input.contentType,
            'content-length': String(upload.fileSize),
            'content-md5': input.contentMd5,
            'if-none-match': '*',
            'x-amz-meta-artwork-receipt': upload.assetId,
          },
        },
      }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))

    yield* responseFor(receipt, uploadUrl)

    const result = yield* Effect.tryPromise({
      try: () =>
        operations.execute({
          key: access.key('prepare_release_artwork_upload', input.requestId),
          normalizedInput: toJsonValue(input),
          now,
          authorize: async (outcome) => (await access.authorize(outcome)).allowed,
          build: (ctx) => ({
            statements: [
              ctx.prepare(
                pendingUploadAssetInsert({
                  assetId,
                  ownerId: access.actor.userId,
                  key,
                  bucket,
                  assetType: 'image',
                  expectedSize: input.fileSize,
                  now,
                  expiresAt: now + PENDING_ASSET_EXPIRY_SECONDS * 1000,
                  fence: ctx.fence,
                  liveGuard: access.guard(),
                }),
              ),
            ],
            assertApplied: pendingUploadAssetApplied({
              assetId,
              ownerId: access.actor.userId,
              fence: ctx.fence,
              liveGuard: access.guard(),
            }),
            outcome: {
              result: receipt,
              revision: null,
              access: { ownerId: access.actor.userId },
            },
          }),
        }),
      catch: unavailable,
    })

    if (result.status !== 'applied' && result.status !== 'replayed')
      return yield* new McpToolError({
        code: result.status,
        message: 'Release artwork upload preparation not applied.',
      })

    const saved = yield* Schema.decodeUnknownEffect(StagedUploadReceipt)(
      result.outcome.result,
    ).pipe(Effect.mapError(unavailable))

    const remaining = Math.floor((saved.expiresAt - (yield* Clock.currentTimeMillis)) / 1000)

    if (remaining <= 0)
      return yield* new McpToolError({
        code: 'expired',
        message: 'Prepare a new release artwork upload requestId.',
      })

    const signedUrl = result.status === 'replayed' ? yield* sign(saved, remaining) : uploadUrl

    return yield* responseFor(saved, signedUrl)
  })

  const replaceReleaseArtwork = Effect.fn('ReleaseEdit.replaceArtwork')(function* (
    raw: typeof ReplaceReleaseArtworkInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ReplaceReleaseArtworkInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const wire = yield* requireCreatorWire

    if (boundedInput(input)) return yield* invalid()

    const access = yield* accessFor(['creator:write', 'assets:upload'])
    const now = yield* Clock.currentTimeMillis

    const upload = yield* resolveUpload({
      access,
      now,
      requestId: input.coverUpload.requestId,
      preparedInput: input.coverUpload,
    })

    if (upload.status !== 'ready') return yield* uploadFailure(upload.status)

    const replacement: ReleaseArtworkReplacement = {
      thumbnail: uploadAsset(upload.receipt, 'image'),
    }

    const operationOptions = operationOptionsFor({
      wire,
      access,
      operation: 'replace_release_artwork',
      requestId: input.requestId,
      input,
      now,
    })

    const result = yield* release
      .replaceArtworkOperation(
        toReleaseTarget(input.target),
        access.actor.userId,
        replacement,
        input.expectedRevision,
        operationOptions,
      )
      .pipe(Effect.mapError(() => unavailable()))

    return yield* finishCommand(result)
  })

  return {
    createRelease,
    getReleaseForEdit,
    updateReleaseMetadata,
    publishRelease,
    unpublishRelease,
    deleteRelease,
    prepareReleaseArtworkUpload,
    replaceReleaseArtwork,
  }
})

export class ReleaseEditService extends Context.Service<
  ReleaseEditService,
  Effect.Success<typeof make>
>()('gbfm/mcp/ReleaseEdit') {}

export const ReleaseEditServiceLayer = Layer.effect(ReleaseEditService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
