import { PreviewResponse, validatePreviewSession } from '@gbfm/core/media-preview-policy'
import { Data, Effect, Redacted, Schema } from 'effect'

export type PrivatePreviewStatus = {
  generation: string
  isLoaded: boolean
  playing: boolean
  didJustFinish: boolean
  currentTime: number
  duration: number
  isBuffering: boolean
  error: string | null
}

export type PrivatePreviewNative = {
  readonly coordinatedSessionVersion: 1
  readonly addListener: (
    event: 'status',
    listener: (status: PrivatePreviewStatus) => void,
  ) => {
    readonly remove: () => void
  }
  readonly begin: (api: string, media: string, origin: string) => Promise<string>
  readonly grant: (generation: string, token: string) => Promise<string>
  readonly install: (generation: string, grant: string, expiresAt: number) => Promise<void>
  readonly prepare: (generation: string) => Promise<void>
  readonly play: (generation: string) => Promise<void>
  readonly pause: (generation: string) => Promise<void>
  readonly seek: (generation: string, seconds: number) => Promise<PrivatePreviewStatus>
  readonly volume: (generation: string, volume: number, muted: boolean) => Promise<void>
  readonly clear: (generation: string) => Promise<void>
}

export class PrivatePreviewUnavailable extends Data.TaggedError('PrivatePreviewUnavailable') {}

export class PrivatePreviewInvalidGrant extends Data.TaggedError('PrivatePreviewInvalidGrant') {}

export class PrivatePreviewCloseFailed extends Data.TaggedError('PrivatePreviewCloseFailed') {}

export const requestPrivatePreviewGrant = Effect.fn('PrivatePreview.requestGrant')(function* (
  native: Pick<PrivatePreviewNative, 'grant'>,
  generation: string,
  token: Redacted.Redacted,
  mediaUrl: string,
  now: number,
) {
  const response = yield* Effect.tryPromise({
    try: () => native.grant(generation, Redacted.value(token)),
    catch: () => new PrivatePreviewUnavailable(),
  })

  const parsed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(PreviewResponse))(
    response,
  ).pipe(Effect.mapError(() => new PrivatePreviewInvalidGrant()))

  return yield* validatePreviewSession(mediaUrl, parsed, now).pipe(
    Effect.mapError(() => new PrivatePreviewInvalidGrant()),
  )
})
