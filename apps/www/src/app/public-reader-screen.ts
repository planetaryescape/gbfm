import { Query } from '@effect/ui'
import { MicroPostScreenResponse } from '@gbfm/api/post'
import { Effect, Schema } from 'effect'

import { Checkpoint, parseCheckpoint } from '../features/reader/location'

export const PublicReaderScreenArgs = Schema.Struct({
  origin: Schema.String,
  realm: Schema.String,
  slug: Checkpoint,
})

export class PublicReaderScreenError extends Schema.TaggedError<PublicReaderScreenError>()(
  'PublicReaderScreenError',
  {},
) {}

export class PublicReaderScreen extends Query.Service<PublicReaderScreen>()(
  'reader/PublicReaderScreen',
  {
    args: PublicReaderScreenArgs,
    success: MicroPostScreenResponse,
    error: PublicReaderScreenError,
    staleTime: '30 seconds',
    idleTimeToLive: '30 seconds',
  },
) {}

const browserFetch: typeof fetch = (input, init) =>
  typeof window === 'undefined'
    ? Promise.reject(new Error('Browser unavailable'))
    : fetch(input, init)

export const publicReaderScreenLayer = (fetchScreen: typeof fetch = browserFetch) =>
  PublicReaderScreen.toLayer(({ origin, slug }) =>
    Effect.gen(function* () {
      const base = URL.parse(origin)

      if (!base || base.origin !== origin || !['https:', 'http:'].includes(base.protocol))
        return yield* Effect.fail(new PublicReaderScreenError())

      if (parseCheckpoint(slug) !== slug) return yield* Effect.fail(new PublicReaderScreenError())

      const url = new URL(`/api/content/posts/micro/${encodeURIComponent(slug)}/screen`, base)
      url.searchParams.set('part', 'main')

      const response = yield* Effect.tryPromise({
        try: (signal) =>
          fetchScreen(url, {
            credentials: 'omit',
            cache: 'no-store',
            redirect: 'error',
            headers: { accept: 'application/json' },
            signal,
          }),
        catch: () => new PublicReaderScreenError(),
      })

      if (!response.ok || (response.url && new URL(response.url).origin !== base.origin))
        return yield* Effect.fail(new PublicReaderScreenError())

      const json: unknown = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: () => new PublicReaderScreenError(),
      })

      const screen = yield* Schema.decodeUnknownEffect(MicroPostScreenResponse)(json).pipe(
        Effect.mapError(() => new PublicReaderScreenError()),
      )

      if (
        screen.post.slug !== slug ||
        screen.post.draft ||
        screen.root.draft ||
        screen.quote?.draft ||
        screen.replies.some((reply) => reply.draft)
      )
        return yield* Effect.fail(new PublicReaderScreenError())

      return { ...screen, replies: [] }
    }),
  )
