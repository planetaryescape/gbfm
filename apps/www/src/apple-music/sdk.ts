import { AppleMusicBrowserToken } from '@gbfm/api/apple-music'
import { Context, Deferred, Effect, Layer, Schema } from 'effect'

import { AppleMusicError } from './connection'

export interface MusicKitInstance {
  readonly isAuthorized: boolean
  readonly isPlaying: boolean
  readonly storefrontId: string
  readonly nowPlayingItem?: {
    readonly id: string
    readonly attributes?: {
      readonly name?: string
      readonly playParams?: { readonly catalogId?: string }
    }
  }
  readonly nowPlayingItemIndex: number
  readonly queue: { readonly length: number }
  authorize(): Promise<string | undefined>
  unauthorize(): Promise<void>
  setQueue(options: {
    readonly song?: string
    readonly album?: string
    readonly playlist?: string
    readonly startPlaying: boolean
  }): Promise<{ readonly length: number } | void>
  playLater(options: {
    readonly song?: string
    readonly album?: string
    readonly playlist?: string
  }): Promise<{ readonly length: number } | void>
  play(): Promise<void>
  pause(): Promise<void>
  stop(): Promise<void>
  skipToNextItem(): Promise<void>
  addEventListener(name: string, listener: (cause: unknown) => void): void
  removeEventListener(name: string, listener: (cause: unknown) => void): void
  readonly api: {
    music(
      path: string,
      query?: Readonly<Record<string, string>>,
      options?: { readonly fetchOptions: RequestInit },
    ): Promise<{ readonly data: unknown } | void>
  }
}

export interface MusicKitApi {
  configure(config: {
    readonly developerToken: string
    readonly app: { readonly name: string; readonly build: string }
  }): Promise<MusicKitInstance | void>
  getInstance(): MusicKitInstance
}

declare global {
  interface Window {
    MusicKit?: MusicKitApi
  }
}

export const loadMusicKit = Effect.scoped(
  Effect.gen(function* () {
    if (window.MusicKit) return window.MusicKit
    const ready = yield* Deferred.make<MusicKitApi, AppleMusicError>()

    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const script = document.createElement('script')
        script.src = 'https://js-cdn.music.apple.com/musickit/v3/musickit.js'
        script.async = true

        const loaded = () => {
          if (window.MusicKit) Deferred.doneUnsafe(ready, Effect.succeed(window.MusicKit))
        }

        const failed = () =>
          Deferred.doneUnsafe(
            ready,
            Effect.fail(new AppleMusicError({ message: 'Apple Music could not load. Try again.' })),
          )

        document.addEventListener('musickitloaded', loaded)
        script.addEventListener('error', failed)
        const timeout = setTimeout(failed, 20_000)
        document.head.append(script)

        return () => {
          clearTimeout(timeout)
          document.removeEventListener('musickitloaded', loaded)
          script.removeEventListener('error', failed)
          script.remove()
        }
      }),
      (cleanup) => Effect.sync(cleanup),
    )

    return yield* Deferred.await(ready)
  }),
)

export class MusicKitBrowser extends Context.Service<
  MusicKitBrowser,
  {
    readonly load: Effect.Effect<MusicKitApi, AppleMusicError>
    readonly token: Effect.Effect<typeof AppleMusicBrowserToken.Type, AppleMusicError>
  }
>()('appleMusic/Browser') {}

export const MusicKitBrowserLive = Layer.succeed(MusicKitBrowser, {
  load: loadMusicKit,
  token: Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (signal) =>
        fetch('/api/apple-music/token', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          signal,
        }),
      catch: () => new AppleMusicError({ message: 'Could not prepare Apple Music. Try again.' }),
    })

    if (!response.ok)
      return yield* new AppleMusicError({
        message: 'Apple Music is unavailable on GBFM right now. You can still open the Apple link.',
      })

    const body = yield* Effect.tryPromise({
      try: () => response.json(),
      catch: () => new AppleMusicError({ message: 'Could not prepare Apple Music. Try again.' }),
    })

    return yield* Schema.decodeUnknownEffect(AppleMusicBrowserToken)(body).pipe(
      Effect.mapError(() => new AppleMusicError({ message: 'Could not prepare Apple Music.' })),
    )
  }),
})
