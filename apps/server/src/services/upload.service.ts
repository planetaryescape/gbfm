import type {
  AbortMultipartUploadInput,
  AbortMultipartUploadResponse,
  CompleteMultipartUploadInput,
  CompleteMultipartUploadResponse,
  InitMultipartUploadInput,
  InitMultipartUploadResponse,
  MultipartUploadStatusResponse,
  PresignImageUploadInput,
  PresignImageUploadResponse,
  PresignMultipartPartInput,
  PresignMultipartPartResponse,
} from '@gbfm/api/upload'
import { Context, Data, Effect, Layer } from 'effect'

import type { DatabaseError, S3Error } from '@/errors'
import { ConfigService } from '@/services/config.service'
import { S3Service } from '@/services/s3.service'
import { UploadAssetService } from '@/services/upload-asset.service'
import {
  buildImageObjectKey,
  buildObjectKey,
  CHUNK_SIZE,
  expectedMultipartPartSize,
  expectedSizeFromKey,
  hasValidMultipartParts,
  MAX_AUDIO_SIZE,
  MAX_IMAGE_SIZE,
  matchesCompletedObject,
  ownsUploadKey,
  PENDING_ASSET_EXPIRY_SECONDS,
  PRESIGNED_IMAGE_URL_EXPIRY_SECONDS,
  PRESIGNED_PART_URL_EXPIRY_SECONDS,
} from '@/services/upload-policy'

export class UploadValidationError extends Data.TaggedError('UploadValidationError')<{
  readonly message: string
}> {}

export class UploadTooLargeError extends Data.TaggedError('UploadTooLargeError')<{
  readonly kind: 'image' | 'audio'
  readonly maxBytes: number
}> {}

export type UploadServiceError = UploadValidationError | UploadTooLargeError | S3Error

export interface UploadMultipartStatusInput {
  readonly key: string
  readonly uploadId: string
}

export type UploadTooLargeServiceError = UploadTooLargeError | S3Error

export type UploadMultipartServiceError = UploadValidationError | S3Error

export interface UploadService {
  readonly presignImage: (
    userId: string,
    input: typeof PresignImageUploadInput.Type,
  ) => Effect.Effect<typeof PresignImageUploadResponse.Type, UploadTooLargeServiceError>
  readonly initMultipartUpload: (
    userId: string,
    input: typeof InitMultipartUploadInput.Type,
  ) => Effect.Effect<typeof InitMultipartUploadResponse.Type, UploadTooLargeServiceError>
  readonly presignMultipartPart: (
    userId: string,
    input: typeof PresignMultipartPartInput.Type,
  ) => Effect.Effect<typeof PresignMultipartPartResponse.Type, UploadMultipartServiceError>
  readonly completeMultipartUpload: (
    userId: string,
    input: typeof CompleteMultipartUploadInput.Type,
  ) => Effect.Effect<typeof CompleteMultipartUploadResponse.Type, UploadMultipartServiceError>
  readonly abortMultipartUpload: (
    userId: string,
    input: typeof AbortMultipartUploadInput.Type,
  ) => Effect.Effect<typeof AbortMultipartUploadResponse.Type, UploadMultipartServiceError>
  readonly multipartUploadStatus: (
    userId: string,
    input: UploadMultipartStatusInput,
  ) => Effect.Effect<typeof MultipartUploadStatusResponse.Type, UploadMultipartServiceError>
}

export const UploadService = Context.Service<UploadService>('UploadService')

// Best-effort: a failure recording lifecycle state must never fail the
// upload/save request it's attached to (see upload-asset.service.ts's
// top-of-file comment) -- logged and swallowed rather than dying or
// propagating, since this table is a future cleanup job's bookkeeping, not
// part of the upload's own correctness.
const recordAssetLifecycle = <A>(effect: Effect.Effect<A, DatabaseError>): Effect.Effect<void> =>
  effect.pipe(
    Effect.asVoid,
    Effect.catchTag('DatabaseError', (cause) =>
      Effect.logError('[upload] failed to record upload_assets lifecycle state', cause),
    ),
  )

const makeUploadService = Effect.gen(function* () {
  const config = yield* ConfigService
  const s3 = yield* S3Service
  const uploadAssets = yield* UploadAssetService

  const requireOwnedExpectedSize = Effect.fn('UploadService.requireOwnedExpectedSize')(function* (
    userId: string,
    key: string,
  ) {
    if (!ownsUploadKey(userId, key))
      return yield* new UploadValidationError({ message: 'Invalid upload key.' })

    const expectedSize = expectedSizeFromKey(userId, key)

    if (expectedSize === null)
      return yield* new UploadValidationError({ message: 'Invalid upload key.' })

    return expectedSize
  })

  const presignImage = Effect.fn('UploadService.presignImage')(function* (
    userId: string,
    input: typeof PresignImageUploadInput.Type,
  ) {
    if (input.fileSize > MAX_IMAGE_SIZE)
      return yield* new UploadTooLargeError({ kind: 'image', maxBytes: MAX_IMAGE_SIZE })

    const key = buildImageObjectKey(userId, input.fileName, crypto.randomUUID())

    const uploadUrl = yield* s3.presignPutObject(
      key,
      input.contentType,
      config.buckets.userContent,
      PRESIGNED_IMAGE_URL_EXPIRY_SECONDS,
    )

    yield* recordAssetLifecycle(
      uploadAssets.createPending({
        userId,
        key,
        bucket: config.buckets.userContent,
        assetType: 'image',
        expectedSize: input.fileSize,
        expiresInSeconds: PENDING_ASSET_EXPIRY_SECONDS,
      }),
    )

    return {
      uploadUrl,
      publicUrl: `${config.urls.bucketRouter}/user-content/${key}`,
      key,
      expiresInSeconds: PRESIGNED_IMAGE_URL_EXPIRY_SECONDS,
    }
  })

  const initMultipartUpload = Effect.fn('UploadService.initMultipartUpload')(function* (
    userId: string,
    input: typeof InitMultipartUploadInput.Type,
  ) {
    if (input.fileSize > MAX_AUDIO_SIZE)
      return yield* new UploadTooLargeError({ kind: 'audio', maxBytes: MAX_AUDIO_SIZE })

    const key = buildObjectKey(
      userId,
      input.fileType,
      input.fileName,
      input.fileSize,
      crypto.randomUUID(),
    )

    const upload = yield* s3.createMultipartUpload(
      key,
      input.contentType,
      input.fileSize,
      config.buckets.userContent,
    )

    yield* recordAssetLifecycle(
      uploadAssets.createPending({
        userId,
        key: upload.key,
        bucket: config.buckets.userContent,
        assetType: 'audio',
        uploadId: upload.uploadId,
        expectedSize: input.fileSize,
        expiresInSeconds: PENDING_ASSET_EXPIRY_SECONDS,
      }),
    )

    return { uploadId: upload.uploadId, key: upload.key, chunkSize: CHUNK_SIZE }
  })

  const presignMultipartPart = Effect.fn('UploadService.presignMultipartPart')(function* (
    userId: string,
    input: typeof PresignMultipartPartInput.Type,
  ) {
    const expectedSize = yield* requireOwnedExpectedSize(userId, input.key)

    // Only partNumber is checked here -- actual byte size can't be
    // validated at presign time since the client hasn't PUT the bytes
    // to S3 yet (this just mints the URL). A client can still push an
    // oversized part straight to S3 after presigning; that garbage
    // isn't reachable (the object never becomes readable pre-completion)
    // and completeMultipartUpload below re-validates every part's real
    // S3-reported size via listMultipartParts + validateMultipartParts,
    // rejecting the whole upload on any mismatch. Worst case is
    // billable-but-unreadable storage until the bucket's abort-
    // incomplete-multipart-upload lifecycle rule reaps it.
    if (expectedMultipartPartSize(expectedSize, input.partNumber) === null)
      return yield* new UploadValidationError({ message: 'Invalid multipart part number.' })

    const url = yield* s3.presignUploadPart(
      input.key,
      input.uploadId,
      input.partNumber,
      config.buckets.userContent,
      PRESIGNED_PART_URL_EXPIRY_SECONDS,
    )

    return {
      url,
      partNumber: input.partNumber,
      expiresInSeconds: PRESIGNED_PART_URL_EXPIRY_SECONDS,
    }
  })

  const completeMultipartUpload = Effect.fn('UploadService.completeMultipartUpload')(function* (
    userId: string,
    input: typeof CompleteMultipartUploadInput.Type,
  ) {
    const expectedSize = yield* requireOwnedExpectedSize(userId, input.key)
    const bucket = config.buckets.userContent
    const completedUrl = `${config.urls.bucketRouter}/user-content/${input.key}`
    const existing = yield* s3.getObjectMetadata(input.key, bucket)

    if (existing) {
      if (!matchesCompletedObject(expectedSize, existing))
        return yield* new UploadValidationError({ message: 'Invalid upload input.' })

      yield* recordAssetLifecycle(uploadAssets.markUploaded(input.key))

      return { url: completedUrl, key: input.key }
    }

    const uploadedParts = yield* s3.listMultipartParts(input.key, input.uploadId, bucket)

    if (!hasValidMultipartParts(expectedSize, uploadedParts))
      return yield* new UploadValidationError({ message: 'Invalid upload input.' })

    const submittedByPartNumber = new Map(input.parts.map((part) => [part.partNumber, part.etag]))

    if (
      input.parts.length !== uploadedParts.length ||
      submittedByPartNumber.size !== uploadedParts.length ||
      uploadedParts.some((part) => submittedByPartNumber.get(part.partNumber) !== part.etag)
    )
      return yield* new UploadValidationError({ message: 'Invalid upload input.' })

    yield* s3
      .completeMultipartUpload(input.key, input.uploadId, input.parts, bucket)
      .pipe(
        Effect.catchTag('S3Error', (completionError) =>
          s3
            .getObjectMetadata(input.key, bucket)
            .pipe(
              Effect.flatMap((object) =>
                matchesCompletedObject(expectedSize, object)
                  ? Effect.void
                  : Effect.fail(completionError),
              ),
            ),
        ),
      )
    yield* recordAssetLifecycle(uploadAssets.markUploaded(input.key))

    return { url: completedUrl, key: input.key }
  })

  const abortMultipartUpload = Effect.fn('UploadService.abortMultipartUpload')(function* (
    userId: string,
    input: typeof AbortMultipartUploadInput.Type,
  ) {
    yield* requireOwnedExpectedSize(userId, input.key)
    yield* s3.abortMultipartUpload(input.key, input.uploadId, config.buckets.userContent)

    return { ok: true as const }
  })

  const multipartUploadStatus = Effect.fn('UploadService.multipartUploadStatus')(function* (
    userId: string,
    input: UploadMultipartStatusInput,
  ) {
    yield* requireOwnedExpectedSize(userId, input.key)

    const parts = yield* s3.listMultipartParts(
      input.key,
      input.uploadId,
      config.buckets.userContent,
    )

    return {
      parts: parts.map(({ partNumber, etag, size }) => ({ partNumber, etag, size })),
    }
  })

  return {
    presignImage,
    initMultipartUpload,
    presignMultipartPart,
    completeMultipartUpload,
    abortMultipartUpload,
    multipartUploadStatus,
  }
})

export const UploadServiceLayer = Layer.effect(UploadService, makeUploadService)
