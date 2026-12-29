import { Api } from '@gbfm/api/api'
import { FileTooLargeError } from '@gbfm/api/errors'
import { AuthSession } from '@gbfm/api/middleware/auth'
import {
  createPreviewGrant,
  isPrivateMediaPath,
  PREVIEW_TTL_MS,
  PRIVATE_CANVAS_PREFIX,
} from '@gbfm/core/media-preview'
import { eq, or } from 'drizzle-orm'
import { Clock, Effect, Layer, Redacted } from 'effect'
import { HttpServerResponse } from 'effect/http'
import { HttpApiBuilder, HttpApiError } from 'effect/http-api'

import { audioCreators, audioTable } from '@/db/audio.schema'
import { postIdsForCreator } from '@/db/creator-membership'
import { Database } from '@/db/layer'
import { musicLabelCreatorsTable } from '@/db/music-entity.schema'
import { postsTable } from '@/db/post.schema'
import { releasesTable } from '@/db/release.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { dieOnS3Error as makeDieOnS3Error } from '@/http/handler-utils'
import { draftPostReader } from '@/lib/draft-post-authorization'
import { ConfigService } from '@/services/config.service'
import { attachedMediaUrls } from '@/services/media-publication'
import {
  hasContiguousUploadParts,
  hasValidMultipartParts,
  ownsUploadKey,
  sanitizeKeySegment,
} from '@/services/upload-policy'
import {
  UploadService,
  UploadServiceLayer,
  type UploadMultipartServiceError,
  type UploadTooLargeServiceError,
} from '@/services/upload.service'

export { expectedMultipartPartSize, matchesCompletedObject } from '@/services/upload-policy'

const dieOnS3Error = makeDieOnS3Error('upload')

export const assertKeyOwnership = (userId: string, key: string) =>
  ownsUploadKey(userId, key) ? Effect.void : new HttpApiError.BadRequest()

export const assertContiguousParts = (parts: ReadonlyArray<{ partNumber: number }>) =>
  hasContiguousUploadParts(parts) ? null : new HttpApiError.BadRequest()

export const validateMultipartParts = (
  expectedSize: number,
  parts: ReadonlyArray<{ partNumber: number; size: number }>,
) => (hasValidMultipartParts(expectedSize, parts) ? null : new HttpApiError.BadRequest())

const mapTooLargeUploadFailure = <A>(effect: Effect.Effect<A, UploadTooLargeServiceError>) =>
  dieOnS3Error(
    effect.pipe(
      Effect.catchTag('UploadTooLargeError', (error) =>
        Effect.fail(
          new FileTooLargeError({
            message: `File too large. Maximum size is ${error.maxBytes / (1024 * 1024)}MB`,
            maxBytes: error.maxBytes,
          }),
        ),
      ),
    ),
  )

const mapMultipartUploadFailure = <A>(effect: Effect.Effect<A, UploadMultipartServiceError>) =>
  dieOnS3Error(
    effect.pipe(
      Effect.catchTag('UploadValidationError', () => Effect.fail(new HttpApiError.BadRequest())),
    ),
  )

const UploadHandlers = HttpApiBuilder.group(Api, 'upload', (handlers) =>
  handlers
    .handle('previewMedia', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const config = yield* ConfigService

        const url = yield* Effect.try({
          try: () => new URL(payload.url),
          catch: () => new HttpApiError.BadRequest(),
        })

        const cdn = new URL(config.urls.bucketRouter)

        if (
          url.origin !== cdn.origin ||
          url.username ||
          url.password ||
          url.hash ||
          !isPrivateMediaPath(url.pathname) ||
          !url.pathname.startsWith('/user-content/private/') ||
          url.pathname.startsWith(`/user-content/${PRIVATE_CANVAS_PREFIX}`)
        )
          return yield* new HttpApiError.BadRequest()

        const owned = url.pathname.startsWith(
          `/user-content/private/${sanitizeKeySegment(user.id)}/`,
        )

        if (!owned && user.role !== 'admin') {
          const db = yield* Database
          const canonicalUrl = `${url.origin}${url.pathname}`

          const allowed = yield* Effect.tryPromise({
            try: async () => {
              const [audio, posts, shows, releases] = await Promise.all([
                db
                  .select({
                    url: audioTable.url,
                    thumbnailUrl: audioTable.thumbnailUrl,
                    bannerImageUrl: audioTable.bannerImageUrl,
                    content: audioTable.content,
                  })
                  .from(audioTable)
                  .innerJoin(audioCreators, eq(audioCreators.audioId, audioTable.id))
                  .where(eq(audioCreators.creatorId, user.id)),
                db
                  .select({
                    thumbnailUrl: postsTable.thumbnailUrl,
                    bannerImageUrl: postsTable.bannerImageUrl,
                    content: postsTable.content,
                  })
                  .from(postsTable)
                  .where(or(postIdsForCreator(db, user.id), draftPostReader(db, user.id))),
                db
                  .select({
                    thumbnailUrl: showsTable.thumbnailUrl,
                    bannerImageUrl: showsTable.bannerImageUrl,
                    content: showsTable.content,
                  })
                  .from(showsTable)
                  .innerJoin(showCreators, eq(showCreators.showId, showsTable.id))
                  .where(eq(showCreators.creatorId, user.id)),
                db
                  .select({
                    thumbnailUrl: releasesTable.thumbnailUrl,
                    bannerImageUrl: releasesTable.bannerImageUrl,
                    content: releasesTable.content,
                  })
                  .from(releasesTable)
                  .innerJoin(
                    musicLabelCreatorsTable,
                    eq(musicLabelCreatorsTable.labelId, releasesTable.labelId),
                  )
                  .where(eq(musicLabelCreatorsTable.creatorId, user.id)),
              ])

              // An episode's caller-supplied showId is not authority over private show artwork.
              return [...audio, ...posts, ...shows, ...releases].some((item) =>
                attachedMediaUrls(item).some(
                  (reference) => reference === canonicalUrl || reference === url.pathname,
                ),
              )
            },
            catch: () => new HttpApiError.ServiceUnavailable(),
          })

          if (!allowed) return yield* new HttpApiError.Forbidden()
        }

        const secret = config.mediaPreviewKey

        if (!secret) return yield* new HttpApiError.ServiceUnavailable()
        const expiresAt = (yield* Clock.currentTimeMillis) + PREVIEW_TTL_MS

        const grant = yield* Effect.tryPromise({
          try: () =>
            createPreviewGrant(
              { path: url.pathname, audience: cdn.origin, expiresAt },
              Redacted.value(secret),
            ),
          catch: () => new HttpApiError.ServiceUnavailable(),
        })

        return HttpServerResponse.setHeader(
          yield* HttpServerResponse.json({
            sessionUrl: new URL('/preview-session', cdn).href,
            grant,
            expiresAt,
          }).pipe(Effect.orDie),
          'cache-control',
          'private, no-store',
        )
      }),
    )
    // Images are a single PUT (no chunking, no multipart session) -- the
    // browser asks for a presigned URL scoped to a key it doesn't control,
    // then PUTs bytes straight to S3. Unlike the old uploadFile proxy, this
    // requires a session: the presigned URL is generated server-side under
    // the caller's own userId-prefixed key, so an unauthenticated caller has
    // no key to even ask for.
    //
    // No separate "confirm" endpoint: an image PUT is one request with no
    // resumability to reconcile (contrast the multipart-audio path, where
    // completeMultipartUpload has real work to do -- verifying parts/etags
    // against S3's own bookkeeping). The upload_assets row this creates
    // starts at `pending` and is never flipped to `uploaded` by this handler;
    // it moves straight to `attached` when the caller's own follow-up write
    // (saving an audio/post/etc. record with this key as its url or
    // thumbnailUrl) succeeds -- see audio.service.ts's createEffect. A
    // `pending` row that never gets attached (PUT failed, or the content save
    // never happened) is exactly what the future cleanup job is for; this
    // task doesn't distinguish "PUT never happened" from "PUT happened but
    // nothing referenced it yet" since neither S3 event notifications nor a
    // client-reported confirm step are in scope here (see PR body).
    .handle('presignImage', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const uploadService = yield* UploadService

        return yield* mapTooLargeUploadFailure(uploadService.presignImage(user.id, payload))
      }).pipe(
        Effect.withSpan('api.upload.image.presign', {
          attributes: { fileSize: payload.fileSize },
        }),
      ),
    )
    .handle('initMultipartUpload', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const uploadService = yield* UploadService

        return yield* mapTooLargeUploadFailure(uploadService.initMultipartUpload(user.id, payload))
      }).pipe(
        Effect.withSpan('api.upload.multipart.init', {
          attributes: { fileType: payload.fileType, fileSize: payload.fileSize },
        }),
      ),
    )
    .handle('presignMultipartPart', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const uploadService = yield* UploadService

        return yield* mapMultipartUploadFailure(
          uploadService.presignMultipartPart(user.id, payload),
        )
      }).pipe(
        Effect.withSpan('api.upload.multipart.presignPart', {
          attributes: { partNumber: payload.partNumber },
        }),
      ),
    )
    .handle('completeMultipartUpload', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const uploadService = yield* UploadService

        return yield* mapMultipartUploadFailure(
          uploadService.completeMultipartUpload(user.id, payload),
        )
      }).pipe(
        Effect.withSpan('api.upload.multipart.complete', {
          attributes: { partCount: payload.parts.length },
        }),
      ),
    )
    .handle('abortMultipartUpload', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const uploadService = yield* UploadService

        return yield* mapMultipartUploadFailure(
          uploadService.abortMultipartUpload(user.id, payload),
        )
      }).pipe(Effect.withSpan('api.upload.multipart.abort')),
    )
    .handle('multipartUploadStatus', ({ query }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const uploadService = yield* UploadService

        return yield* mapMultipartUploadFailure(
          uploadService.multipartUploadStatus(user.id, {
            key: query.key,
            uploadId: query.uploadId,
          }),
        )
      }).pipe(Effect.withSpan('api.upload.multipart.status')),
    ),
)

export const UploadHandlersLive = UploadHandlers.pipe(Layer.provide(UploadServiceLayer))
