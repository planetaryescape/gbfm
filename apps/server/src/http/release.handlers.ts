import { Api } from '@gbfm/api/api'
import { AuthSession } from '@gbfm/api/middleware/auth'
import { ValidationHttpError } from '@gbfm/api/post'
import { Effect } from 'effect'
import { HttpApiBuilder, HttpApiError } from 'effect/http-api'

import { dieOnDatabaseError as makeDieOnDatabaseError } from '@/http/handler-utils'
import { omitUndefined } from '@/lib/omit-undefined'
import { CommandAuthority, makeSessionCommandAuthority } from '@/mcp/command-authority'
import { ReleaseService } from '@/services/release.service'

const dieOnDatabaseError = makeDieOnDatabaseError('release')

const toReleaseResponse = <
  T extends { createdAt: Date; updatedAt: Date; releaseDate: Date | null },
>(
  release: T,
) => ({
  ...release,
  createdAt: release.createdAt.toISOString(),
  updatedAt: release.updatedAt.toISOString(),
  releaseDate: release.releaseDate ? release.releaseDate.toISOString() : null,
})

export const ReleaseHandlersLive = HttpApiBuilder.group(Api, 'release', (handlers) =>
  handlers
    .handle('createRelease', ({ payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const { tags, streamingLinks, ...releaseData } = payload

        const svc = yield* ReleaseService

        const release = yield* dieOnDatabaseError(
          svc
            .create(
              omitUndefined({
                ...releaseData,
                tags: tags ? [...tags] : undefined,
                streamingLinks: streamingLinks ? [...streamingLinks] : undefined,
                releaseDate: new Date(payload.releaseDate),
              }),
              user.id,
              user.role ?? 'user',
            )
            .pipe(
              Effect.catchTag('ConflictError', () => new HttpApiError.Conflict()),
              Effect.catchTag('NotFoundError', () => new HttpApiError.NotFound()),
              Effect.catchTag('UnauthorizedError', () => new HttpApiError.Unauthorized()),
              Effect.catchTag('S3Error', () => new HttpApiError.InternalServerError()),
              Effect.catchTag('ValidationError', () => new ValidationHttpError()),
            ),
        )

        return toReleaseResponse(release)
      }),
    )
    .handle('getReleaseBySlug', ({ params }) =>
      Effect.gen(function* () {
        const svc = yield* ReleaseService

        const release = yield* dieOnDatabaseError(
          svc
            .getBySlug(params.slug)
            .pipe(Effect.catchTag('NotFoundError', () => new HttpApiError.NotFound())),
        )

        return toReleaseResponse(release)
      }),
    )
    .handle('getReleaseBySlugForEdit', ({ params }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const svc = yield* ReleaseService

        const release = yield* dieOnDatabaseError(
          svc.getBySlugForEdit(params.slug, user.id, user.role ?? 'user').pipe(
            Effect.catchTag('NotFoundError', () => new HttpApiError.NotFound()),
            Effect.catchTag('UnauthorizedError', () => new HttpApiError.Unauthorized()),
          ),
        )

        return toReleaseResponse(release)
      }),
    )
    .handle('updateReleaseBySlug', ({ params, payload }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const { tags, streamingLinks, releaseDate, ...updateData } = payload

        const svc = yield* ReleaseService
        const authority = yield* makeSessionCommandAuthority

        const release = yield* dieOnDatabaseError(
          svc
            .update(
              params.slug,
              user.id,
              user.role ?? 'user',
              omitUndefined({
                ...updateData,
                ...(tags && { tags: [...tags] }),
                ...(streamingLinks && { streamingLinks: [...streamingLinks] }),
                ...(releaseDate && { releaseDate: new Date(releaseDate) }),
              }),
            )
            .pipe(
              Effect.provideService(CommandAuthority, authority),
              Effect.catchTag('NotFoundError', () => new HttpApiError.NotFound()),
              Effect.catchTag('UnauthorizedError', () => new HttpApiError.Unauthorized()),
              Effect.catchTag('ConflictError', () => new HttpApiError.Conflict()),
              Effect.catchTag('S3Error', () => new HttpApiError.InternalServerError()),
              Effect.catchTag('ValidationError', () => new ValidationHttpError()),
            ),
        )

        return toReleaseResponse(release)
      }),
    )
    .handle('deleteReleaseBySlug', ({ params }) =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession
        const svc = yield* ReleaseService
        const authority = yield* makeSessionCommandAuthority
        yield* dieOnDatabaseError(
          svc.delete(params.slug, user.id, user.role ?? 'user').pipe(
            Effect.provideService(CommandAuthority, authority),
            Effect.catchTag('NotFoundError', () => new HttpApiError.NotFound()),
            Effect.catchTag('UnauthorizedError', () => new HttpApiError.Unauthorized()),
            Effect.catchTag('ConflictError', () => new HttpApiError.Conflict()),
          ),
        )

        return { message: 'Release deleted successfully' }
      }),
    ),
)
