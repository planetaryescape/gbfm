import type { McpScope } from '@gbfm/core/editorial-mcp'
import type { SQL } from 'drizzle-orm'
import { Clock, Context, Effect, Layer, Match, Option, Result, Schema } from 'effect'

import type { DatabaseError, S3Error } from '@/errors'
import type { OperationKey, OperationOutcome, OperationResult } from '@/mcp/operations/store'
import { AudioService, type AudioEditTarget } from '@/services/audio.service'
import { ConfigService } from '@/services/config.service'
import type {
  AudioMediaReplacement,
  AudioMetadataPatch,
} from '@/services/creator-command/audio-authoring'
import {
  creatorUploadUrl,
  pendingUploadAssetApplied,
  pendingUploadAssetInsert,
  resolveStagedUpload,
  StagedUploadReceipt,
  type CreatorUploadAsset,
} from '@/services/creator-command/media-assets'
import {
  CreatorOperationSummary,
  type CreatorAuthoringOperationOptions,
} from '@/services/creator-command/operation'
import type {
  ShowArtworkReplacement,
  ShowCreateData,
  ShowMetadataPatch,
} from '@/services/creator-command/show-authoring'
import { ShowService } from '@/services/show.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import {
  PRESIGNED_IMAGE_URL_EXPIRY_SECONDS,
  PENDING_ASSET_EXPIRY_SECONDS,
  buildImageObjectKey,
} from '@/services/upload-policy'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { McpOperationStore, type JsonValue } from '../operations/store'
import { MAX_MCP_RESPONSE_BYTES } from '../wire-response'
import {
  CreateShowInput,
  GetShowForEditInput,
  PrepareArtworkUploadInput,
  PreparedArtworkUpload,
  PublishMixInput,
  PublishShowInput,
  ReplaceMixArtworkInput,
  ReplaceMixAudioInput,
  ReplaceShowArtworkInput,
  ShowForEditResult,
  UpdateMixMetadataInput,
  UpdateShowMetadataInput,
} from './authoring-contracts'
import { CreatorCommandResult } from './contracts'
import { checkCreatorResponse, creatorResultFits, requireCreatorWire } from './wire'

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Creator authoring unavailable; retry only the identical request.',
  })

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid creator authoring input.' })

const denied = () =>
  new McpToolError({ code: 'access_denied', message: 'Creator authoring access denied.' })

interface AuthoringAccess {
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

const toJsonValue = (value: JsonValue): JsonValue =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(JSON.stringify(value))

type AuthoringTarget = { readonly id: string } | { readonly slug: string }

const toAudioTarget = (target: AuthoringTarget): AudioEditTarget =>
  'id' in target ? { id: target.id } : { slug: target.slug }

const toShowTarget = (target: AuthoringTarget) =>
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
  const audio = yield* AudioService
  const show = yield* ShowService

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(
    yield* EditorialMcpConfig,
  ).pipe(Effect.mapError(unavailable))

  const requireScopes = (scopes: ReadonlyArray<McpScope>) =>
    authorization
      .requireScopes(scopes)
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

  const accessFor = Effect.fn('CreatorAuthoring.access')(function* (
    scopes: ReadonlyArray<McpScope>,
  ) {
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

    const result: AuthoringAccess = {
      actor,
      authorize,
      guard: () => clock.liveGuard,
      key,
    }

    return result
  })

  const boundedInput = (input: JsonValue) =>
    new TextEncoder().encode(JSON.stringify(input)).byteLength > MAX_MCP_RESPONSE_BYTES
      ? invalid()
      : undefined

  const finishCommand = (kind: 'mix' | 'show', result: OperationResult) =>
    Effect.gen(function* () {
      if (result.status !== 'applied' && result.status !== 'replayed')
        return yield* new McpToolError({
          code: result.status,
          message: `Creator authoring ${result.status}.`,
        })

      const summary = yield* Schema.decodeUnknownEffect(CreatorOperationSummary)(
        result.outcome.result,
      ).pipe(Effect.mapError(unavailable))

      return yield* Schema.decodeUnknownEffect(CreatorCommandResult)({
        endpoint,
        status: 'applied',
        replayed: result.status === 'replayed',
        target: {
          kind,
          targetId: summary.id,
          revision: summary.revision,
          state: summary.draft ? 'unpublished' : 'published',
        },
      }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))
    })

  const executeAuthoringCommand = (options: {
    readonly operation: string
    readonly requestId: string
    readonly input: JsonValue
    readonly scopes: ReadonlyArray<McpScope>
    readonly kind: 'mix' | 'show'
    readonly execute: (context: {
      readonly access: AuthoringAccess
      readonly operationOptions: CreatorAuthoringOperationOptions
    }) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  }) =>
    Effect.gen(function* () {
      const wire = yield* requireCreatorWire

      if (boundedInput(options.input)) return yield* invalid()

      const access = yield* accessFor(options.scopes)
      const now = yield* Clock.currentTimeMillis

      const operationOptions: CreatorAuthoringOperationOptions = {
        store: operations,
        key: access.key(options.operation, options.requestId),
        normalizedInput: toJsonValue(options.input),
        now,
        authorize: access.authorize,
        verifyResultFits: (summary) =>
          creatorResultFits(wire, endpoint, {
            kind: options.kind,
            targetId: summary.id,
            revision: summary.revision,
            state: summary.draft ? 'unpublished' : 'published',
          }),
      }

      const result = yield* options
        .execute({ access, operationOptions })
        .pipe(Effect.mapError(() => unavailable()))

      return yield* finishCommand(options.kind, result)
    })

  const resolveUpload = (options: {
    readonly access: AuthoringAccess
    readonly now: number
    readonly requestId: string
    readonly preparedInput: JsonValue
    readonly preparedOperation: 'prepare_mix_audio_upload' | 'prepare_artwork_upload'
  }) =>
    Effect.promise(() =>
      resolveStagedUpload({
        operations,
        store: storage,
        key: options.access.key(options.preparedOperation, options.requestId),
        normalizedInput: toJsonValue(options.preparedInput),
        now: options.now,
        authorize: async (outcome) => (await options.access.authorize(outcome)).allowed,
      }),
    )

  const uploadAsset = (
    receipt: StagedUploadReceipt,
    assetType: 'image' | 'audio',
  ): CreatorUploadAsset => ({
    assetId: receipt.assetId,
    key: receipt.key,
    bucket: receipt.bucket,
    expectedSize: receipt.fileSize,
    assetType,
  })

  const updateMixMetadata = Effect.fn('CreatorAuthoring.updateMixMetadata')(function* (
    raw: typeof UpdateMixMetadataInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(UpdateMixMetadataInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const patch: AudioMetadataPatch = {
      ...(input.title === undefined ? undefined : { title: input.title }),
      ...(input.description === undefined ? undefined : { description: input.description }),
      ...(input.slug === undefined ? undefined : { slug: input.slug }),
      ...(input.tags === undefined ? undefined : { tags: input.tags }),
      ...(input.artistIds === undefined ? undefined : { artistIds: input.artistIds }),
      ...(input.creatorIds === undefined ? undefined : { creatorIds: input.creatorIds }),
      ...(input.showId === undefined ? undefined : { showId: input.showId }),
      ...(input.episodeNumber === undefined ? undefined : { episodeNumber: input.episodeNumber }),
    }

    return yield* executeAuthoringCommand({
      operation: 'update_mix_metadata',
      requestId: input.requestId,
      input,
      scopes: ['creator:read', 'creator:write'],
      kind: 'mix',
      execute: ({ access, operationOptions }) =>
        audio.updateMetadataOperation(
          toAudioTarget(input.target),
          access.actor.userId,
          patch,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const publishMix = Effect.fn('CreatorAuthoring.publishMix')(function* (
    raw: typeof PublishMixInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(PublishMixInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    return yield* executeAuthoringCommand({
      operation: 'publish_mix',
      requestId: input.requestId,
      input,
      scopes: ['creator:write', 'content:publish'],
      kind: 'mix',
      execute: ({ access, operationOptions }) =>
        audio.publishMixOperation(
          toAudioTarget(input.target),
          access.actor.userId,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const replaceMixAudio = Effect.fn('CreatorAuthoring.replaceMixAudio')(function* (
    raw: typeof ReplaceMixAudioInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ReplaceMixAudioInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const wire = yield* requireCreatorWire

    if (boundedInput(input)) return yield* invalid()

    const access = yield* accessFor(['creator:write', 'assets:upload'])
    const now = yield* Clock.currentTimeMillis

    const upload = yield* resolveUpload({
      access,
      now,
      requestId: input.upload.requestId,
      preparedInput: input.upload,
      preparedOperation: 'prepare_mix_audio_upload',
    })

    if (upload.status !== 'ready') return yield* uploadFailure(upload.status)

    const replacement: AudioMediaReplacement = {
      audio: uploadAsset(upload.receipt, 'audio'),
    }

    const operationOptions: CreatorAuthoringOperationOptions = {
      store: operations,
      key: access.key('replace_mix_audio', input.requestId),
      normalizedInput: toJsonValue(input),
      now,
      authorize: access.authorize,
      verifyResultFits: (summary) =>
        creatorResultFits(wire, endpoint, {
          kind: 'mix',
          targetId: summary.id,
          revision: summary.revision,
          state: summary.draft ? 'unpublished' : 'published',
        }),
    }

    const result = yield* audio
      .replaceMediaOperation(
        toAudioTarget(input.target),
        access.actor.userId,
        replacement,
        input.expectedRevision,
        operationOptions,
      )
      .pipe(Effect.mapError(() => unavailable()))

    return yield* finishCommand('mix', result)
  })

  const prepareArtworkUpload = Effect.fn('CreatorAuthoring.prepareArtworkUpload')(function* (
    raw: typeof PrepareArtworkUploadInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(PrepareArtworkUploadInput, {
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
      Schema.decodeUnknownEffect(PreparedArtworkUpload)({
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
          key: access.key('prepare_artwork_upload', input.requestId),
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
        message: 'Artwork upload preparation not applied.',
      })

    const saved = yield* Schema.decodeUnknownEffect(StagedUploadReceipt)(
      result.outcome.result,
    ).pipe(Effect.mapError(unavailable))

    const remaining = Math.floor((saved.expiresAt - (yield* Clock.currentTimeMillis)) / 1000)

    if (remaining <= 0)
      return yield* new McpToolError({
        code: 'expired',
        message: 'Prepare a new artwork upload requestId.',
      })

    const signedUrl = result.status === 'replayed' ? yield* sign(saved, remaining) : uploadUrl

    return yield* responseFor(saved, signedUrl)
  })

  const replaceMixArtwork = Effect.fn('CreatorAuthoring.replaceMixArtwork')(function* (
    raw: typeof ReplaceMixArtworkInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ReplaceMixArtworkInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const wire = yield* requireCreatorWire

    if (boundedInput(input)) return yield* invalid()

    const access = yield* accessFor(['creator:write', 'assets:upload'])
    const now = yield* Clock.currentTimeMillis

    const cover = input.coverUpload
      ? yield* resolveUpload({
          access,
          now,
          requestId: input.coverUpload.requestId,
          preparedInput: input.coverUpload,
          preparedOperation: 'prepare_artwork_upload',
        })
      : undefined

    const banner = input.bannerUpload
      ? yield* resolveUpload({
          access,
          now,
          requestId: input.bannerUpload.requestId,
          preparedInput: input.bannerUpload,
          preparedOperation: 'prepare_artwork_upload',
        })
      : undefined

    if (cover && cover.status !== 'ready') return yield* uploadFailure(cover.status)

    if (banner && banner.status !== 'ready') return yield* uploadFailure(banner.status)

    const replacement: AudioMediaReplacement = {
      ...(cover ? { thumbnail: uploadAsset(cover.receipt, 'image') } : undefined),
      ...(banner ? { banner: uploadAsset(banner.receipt, 'image') } : undefined),
    }

    const operationOptions: CreatorAuthoringOperationOptions = {
      store: operations,
      key: access.key('replace_mix_artwork', input.requestId),
      normalizedInput: toJsonValue(input),
      now,
      authorize: access.authorize,
      verifyResultFits: (summary) =>
        creatorResultFits(wire, endpoint, {
          kind: 'mix',
          targetId: summary.id,
          revision: summary.revision,
          state: summary.draft ? 'unpublished' : 'published',
        }),
    }

    const result = yield* audio
      .replaceMediaOperation(
        toAudioTarget(input.target),
        access.actor.userId,
        replacement,
        input.expectedRevision,
        operationOptions,
      )
      .pipe(Effect.mapError(() => unavailable()))

    return yield* finishCommand('mix', result)
  })

  const createShow = Effect.fn('CreatorAuthoring.createShow')(function* (
    raw: typeof CreateShowInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(CreateShowInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const data: ShowCreateData = {
      title: input.title,
      ...(input.slug === undefined ? undefined : { slug: input.slug }),
      ...(input.description === undefined ? undefined : { description: input.description }),
      content: input.content,
      ...(input.tags === undefined ? undefined : { tags: input.tags }),
      ...(input.hostIds === undefined ? undefined : { hostIds: input.hostIds }),
    }

    return yield* executeAuthoringCommand({
      operation: 'create_show',
      requestId: input.requestId,
      input,
      scopes: ['creator:write'],
      kind: 'show',
      execute: ({ access, operationOptions }) =>
        show.createOperation(data, access.actor.userId, operationOptions),
    })
  })

  const getShowForEdit = Effect.fn('CreatorAuthoring.getShowForEdit')(function* (
    raw: typeof GetShowForEditInput.Type,
  ) {
    yield* requireCreatorWire

    const input = yield* Schema.decodeUnknownEffect(GetShowForEditInput, {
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

    const target = toShowTarget(input.target)

    const selected = yield* (
      'id' in target
        ? show.getByIdForEdit(target.id, actor.userId, actor.role)
        : show.getBySlugForEdit(target.slug, actor.userId, actor.role)
    ).pipe(
      Effect.catchTags({
        NotFoundError: () =>
          Effect.fail(new McpToolError({ code: 'not_found', message: 'Show not found.' })),
        UnauthorizedError: () =>
          Effect.fail(new McpToolError({ code: 'access_denied', message: 'Show access denied.' })),
        DatabaseError: () => Effect.fail(unavailable()),
      }),
    )

    const finalCheckpoint = yield* authority
      .checkpoint(['creator:read'])
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

    if (finalCheckpoint.actorId !== actor.userId) return yield* denied()

    const result = yield* Schema.decodeUnknownEffect(ShowForEditResult)({
      endpoint,
      show: {
        id: selected.id,
        slug: selected.slug,
        title: selected.title,
        description: selected.description,
        content: selected.content,
        draft: selected.draft,
        revision: selected.revision,
        tags: selected.tags ?? [],
        hostIds: (selected.hosts ?? []).map(({ id }) => id).toSorted(),
        thumbnailUrl: selected.thumbnailUrl,
        bannerImageUrl: selected.bannerImageUrl,
        createdAt: selected.createdAt.toISOString(),
        updatedAt: selected.updatedAt.toISOString(),
      },
    }).pipe(Effect.mapError(unavailable))

    return yield* checkCreatorResponse(result)
  })

  const updateShowMetadata = Effect.fn('CreatorAuthoring.updateShowMetadata')(function* (
    raw: typeof UpdateShowMetadataInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(UpdateShowMetadataInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const patch: ShowMetadataPatch = {
      ...(input.title === undefined ? undefined : { title: input.title }),
      ...(input.description === undefined ? undefined : { description: input.description }),
      ...(input.slug === undefined ? undefined : { slug: input.slug }),
      ...(input.content === undefined ? undefined : { content: input.content }),
      ...(input.tags === undefined ? undefined : { tags: input.tags }),
      ...(input.hostIds === undefined ? undefined : { hostIds: input.hostIds }),
    }

    return yield* executeAuthoringCommand({
      operation: 'update_show_metadata',
      requestId: input.requestId,
      input,
      scopes: ['creator:read', 'creator:write'],
      kind: 'show',
      execute: ({ access, operationOptions }) =>
        show.updateMetadataOperation(
          toShowTarget(input.target),
          access.actor.userId,
          patch,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const publishShow = Effect.fn('CreatorAuthoring.publishShow')(function* (
    raw: typeof PublishShowInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(PublishShowInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    return yield* executeAuthoringCommand({
      operation: 'publish_show',
      requestId: input.requestId,
      input,
      scopes: ['creator:write', 'content:publish'],
      kind: 'show',
      execute: ({ access, operationOptions }) =>
        show.publishShowOperation(
          toShowTarget(input.target),
          access.actor.userId,
          input.expectedRevision,
          operationOptions,
        ),
    })
  })

  const replaceShowArtwork = Effect.fn('CreatorAuthoring.replaceShowArtwork')(function* (
    raw: typeof ReplaceShowArtworkInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ReplaceShowArtworkInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const wire = yield* requireCreatorWire

    if (boundedInput(input)) return yield* invalid()

    const access = yield* accessFor(['creator:write', 'assets:upload'])
    const now = yield* Clock.currentTimeMillis

    const cover = input.coverUpload
      ? yield* resolveUpload({
          access,
          now,
          requestId: input.coverUpload.requestId,
          preparedInput: input.coverUpload,
          preparedOperation: 'prepare_artwork_upload',
        })
      : undefined

    const banner = input.bannerUpload
      ? yield* resolveUpload({
          access,
          now,
          requestId: input.bannerUpload.requestId,
          preparedInput: input.bannerUpload,
          preparedOperation: 'prepare_artwork_upload',
        })
      : undefined

    if (cover && cover.status !== 'ready') return yield* uploadFailure(cover.status)

    if (banner && banner.status !== 'ready') return yield* uploadFailure(banner.status)

    const replacement: ShowArtworkReplacement = {
      ...(cover ? { thumbnail: uploadAsset(cover.receipt, 'image') } : undefined),
      ...(banner ? { banner: uploadAsset(banner.receipt, 'image') } : undefined),
    }

    const operationOptions: CreatorAuthoringOperationOptions = {
      store: operations,
      key: access.key('replace_show_artwork', input.requestId),
      normalizedInput: toJsonValue(input),
      now,
      authorize: access.authorize,
      verifyResultFits: (summary) =>
        creatorResultFits(wire, endpoint, {
          kind: 'show',
          targetId: summary.id,
          revision: summary.revision,
          state: summary.draft ? 'unpublished' : 'published',
        }),
    }

    const result = yield* show
      .replaceArtworkOperation(
        toShowTarget(input.target),
        access.actor.userId,
        replacement,
        input.expectedRevision,
        operationOptions,
      )
      .pipe(Effect.mapError(() => unavailable()))

    return yield* finishCommand('show', result)
  })

  return {
    updateMixMetadata,
    publishMix,
    replaceMixAudio,
    prepareArtworkUpload,
    replaceMixArtwork,
    createShow,
    getShowForEdit,
    updateShowMetadata,
    publishShow,
    replaceShowArtwork,
  }
})

export class CreatorAuthoringService extends Context.Service<
  CreatorAuthoringService,
  Effect.Success<typeof make>
>()('gbfm/mcp/CreatorAuthoring') {}

export const CreatorAuthoringServiceLayer = Layer.effect(CreatorAuthoringService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
