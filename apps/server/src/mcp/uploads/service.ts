import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Context, Effect, Layer, Match, Schema } from 'effect'

import { sanitizeKeySegment } from '@/services/upload-policy'
import {
  UploadService,
  UploadServiceLayer,
  type UploadServiceError,
} from '@/services/upload.service'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import {
  AbortedMultipartUploadResult,
  AbortMultipartUploadInput,
  CompletedMultipartUploadResult,
  CompleteMultipartUploadInput,
  InitMultipartUploadInput,
  InitMultipartUploadResult,
  MultipartStatusInput,
  MultipartUploadStatusResult,
  PreparedImageUploadResult,
  PresignImageUploadInput,
  PresignedPartResult,
  PresignMultipartPartInput,
} from './contracts'

const uploadScopes: ReadonlyArray<McpScope> = ['assets:upload']

const invalid = (message = 'Invalid upload input.') =>
  new McpToolError({ code: 'invalid_input', message })

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Upload service unavailable. Inspect or retry with identical arguments.',
  })

const denied = () => new McpToolError({ code: 'access_denied', message: 'Upload access denied.' })

const mapUploadServiceError = (error: UploadServiceError) =>
  Match.value(error).pipe(
    Match.tag('UploadTooLargeError', (failure) =>
      invalid(
        failure.kind === 'image'
          ? 'Image file exceeds the maximum supported size.'
          : 'Audio file exceeds the maximum supported size.',
      ),
    ),
    Match.tag('UploadValidationError', (failure) => invalid(failure.message)),
    Match.tag('S3Error', () => unavailable()),
    Match.exhaustive,
  )

const make = Effect.gen(function* () {
  const authorization = yield* McpAuthorization
  const uploads = yield* UploadService
  const mcpConfig = yield* EditorialMcpConfig

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(mcpConfig).pipe(
    Effect.mapError(() => unavailable()),
  )

  const authorize = () =>
    authorization.requireScopes(uploadScopes).pipe(
      Effect.mapError((error) =>
        error.code === 'access_denied'
          ? denied()
          : new McpToolError({
              code: 'unavailable',
              message: 'Upload authorization unavailable.',
            }),
      ),
    )

  const prepareImageUpload = Effect.fn('UploadsMcp.prepareImageUpload')(function* (
    raw: typeof PresignImageUploadInput.Type,
  ) {
    const actor = yield* authorize()

    const input = yield* Schema.decodeUnknownEffect(PresignImageUploadInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    if (['.', '..'].includes(sanitizeKeySegment(input.fileName)))
      return yield* invalid('Invalid upload file name.')

    const upload = yield* uploads
      .presignImage(actor.userId, input)
      .pipe(Effect.mapError(mapUploadServiceError))

    return yield* Schema.decodeUnknownEffect(PreparedImageUploadResult)({
      endpoint,
      upload,
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const initMultipartUpload = Effect.fn('UploadsMcp.initMultipartUpload')(function* (
    raw: typeof InitMultipartUploadInput.Type,
  ) {
    const actor = yield* authorize()

    const input = yield* Schema.decodeUnknownEffect(InitMultipartUploadInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const upload = yield* uploads
      .initMultipartUpload(actor.userId, input)
      .pipe(Effect.mapError(mapUploadServiceError))

    return yield* Schema.decodeUnknownEffect(InitMultipartUploadResult)({
      endpoint,
      upload,
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const presignMultipartPart = Effect.fn('UploadsMcp.presignMultipartPart')(function* (
    raw: typeof PresignMultipartPartInput.Type,
  ) {
    const actor = yield* authorize()

    const input = yield* Schema.decodeUnknownEffect(PresignMultipartPartInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const upload = yield* uploads
      .presignMultipartPart(actor.userId, input)
      .pipe(Effect.mapError(mapUploadServiceError))

    return yield* Schema.decodeUnknownEffect(PresignedPartResult)({
      endpoint,
      upload,
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const completeMultipartUpload = Effect.fn('UploadsMcp.completeMultipartUpload')(function* (
    raw: typeof CompleteMultipartUploadInput.Type,
  ) {
    const actor = yield* authorize()

    const input = yield* Schema.decodeUnknownEffect(CompleteMultipartUploadInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const upload = yield* uploads
      .completeMultipartUpload(actor.userId, input)
      .pipe(Effect.mapError(mapUploadServiceError))

    return yield* Schema.decodeUnknownEffect(CompletedMultipartUploadResult)({
      endpoint,
      upload,
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const abortMultipartUpload = Effect.fn('UploadsMcp.abortMultipartUpload')(function* (
    raw: typeof AbortMultipartUploadInput.Type,
  ) {
    const actor = yield* authorize()

    const input = yield* Schema.decodeUnknownEffect(AbortMultipartUploadInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const upload = yield* uploads
      .abortMultipartUpload(actor.userId, input)
      .pipe(Effect.mapError(mapUploadServiceError))

    return yield* Schema.decodeUnknownEffect(AbortedMultipartUploadResult)({
      endpoint,
      ok: upload.ok,
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const getMultipartUploadStatus = Effect.fn('UploadsMcp.getMultipartUploadStatus')(function* (
    raw: typeof MultipartStatusInput.Type,
  ) {
    const actor = yield* authorize()

    const input = yield* Schema.decodeUnknownEffect(MultipartStatusInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const upload = yield* uploads
      .multipartUploadStatus(actor.userId, input)
      .pipe(Effect.mapError(mapUploadServiceError))

    return yield* Schema.decodeUnknownEffect(MultipartUploadStatusResult)({
      endpoint,
      upload: {
        key: input.key,
        parts: upload.parts,
      },
    }).pipe(Effect.mapError(() => unavailable()))
  })

  return {
    prepareImageUpload,
    initMultipartUpload,
    presignMultipartPart,
    completeMultipartUpload,
    abortMultipartUpload,
    getMultipartUploadStatus,
  }
})

export class UploadsMcpService extends Context.Service<
  UploadsMcpService,
  Effect.Success<typeof make>
>()('gbfm/mcp/Uploads') {}

export const UploadsMcpServiceLayer = Layer.effect(UploadsMcpService, make).pipe(
  Layer.provide(UploadServiceLayer),
  Layer.provide(McpAuthorizationLive),
)
