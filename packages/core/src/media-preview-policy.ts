import { Context, Data, Effect, Layer, Redacted, Schema } from 'effect'

import { isPrivateMediaPath } from './media-preview'

export const PreviewResponse = Schema.Struct({
  sessionUrl: Schema.String,
  grant: Schema.String,
  expiresAt: Schema.Number,
})

export class InvalidPreviewSession extends Data.TaggedError('InvalidPreviewSession') {}

export const validatePreviewSession = Effect.fn('MediaPreview.validateSession')(function* (
  mediaUrl: string,
  response: typeof PreviewResponse.Type,
  now: number,
) {
  const urls = yield* Effect.try({
    try: () => ({ media: new URL(mediaUrl), endpoint: new URL(response.sessionUrl) }),
    catch: () => new InvalidPreviewSession(),
  })

  const { media, endpoint } = urls

  if (
    media.protocol !== 'https:' ||
    media.username !== '' ||
    media.password !== '' ||
    media.hash !== '' ||
    !isPrivateMediaPath(media.pathname) ||
    !media.pathname.startsWith('/user-content/private/') ||
    endpoint.origin !== media.origin ||
    endpoint.username !== '' ||
    endpoint.password !== '' ||
    endpoint.pathname !== '/preview-session' ||
    endpoint.search !== '' ||
    endpoint.hash !== '' ||
    response.grant.length === 0 ||
    response.grant.length > 4096 ||
    !Number.isFinite(response.expiresAt) ||
    response.expiresAt <= now
  )
    return yield* new InvalidPreviewSession()

  return {
    sessionUrl: endpoint.href,
    grant: Redacted.make(response.grant),
    expiresAt: response.expiresAt,
  }
})

export const previewRefreshDelay = (expiresAt: number, now: number) =>
  Math.max(5_000, expiresAt - now - 180_000)

export class MediaPreviewPolicy extends Context.Service<
  MediaPreviewPolicy,
  {
    readonly validate: typeof validatePreviewSession
    readonly refreshDelay: typeof previewRefreshDelay
  }
>()('gbfm/MediaPreviewPolicy') {}

export const MediaPreviewPolicyLive = Layer.succeed(MediaPreviewPolicy, {
  validate: validatePreviewSession,
  refreshDelay: previewRefreshDelay,
})
