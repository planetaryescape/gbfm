import { Clock, Effect, FiberSet, Layer, Option, Schema, Semaphore, SubscriptionRef } from 'effect'

import {
  notifyAppleBrowserPlaybackStarted,
  onMixPlaybackStarted,
  onSpotifyBrowserPlaybackStarted,
} from '../spotify/audio-coordination'
import { AppleConnection, AppleMusicError, emptyAppleSnapshot, AppleOperation } from './connection'
import { appleMusicEntityFromUrl } from './entity'
import { MusicKitBrowser, MusicKitBrowserLive, type MusicKitInstance } from './sdk'

const EquivalentSongs = Schema.Struct({
  data: Schema.Struct({
    data: Schema.Array(Schema.Struct({ id: Schema.NonEmptyString })),
  }),
})

const errorName = Schema.Struct({ name: Schema.String })

const parseAppleFailure = (cause: unknown) => {
  const decoded = Schema.decodeUnknownOption(errorName)(cause)
  const name = Option.isSome(decoded) ? decoded.value.name : ''

  switch (name) {
    case 'AUTHORIZATION_ERROR':
    case 'UNAUTHORIZED_ERROR':
    case 'TOKEN_EXPIRED':
      return new AppleMusicError({ message: 'Apple sign-in failed or expired. Connect again.' })
    case 'SUBSCRIPTION_ERROR':
    case 'STREAM_UPSELL':
      return new AppleMusicError({ message: 'An active Apple Music subscription is required.' })
    case 'USER_INTERACTION_REQUIRED':
      return new AppleMusicError({ message: 'Press Play again to allow browser audio.' })
    case 'CONTENT_UNAVAILABLE':
    case 'CONTENT_RESTRICTED':
    case 'CONTENT_UNSUPPORTED':
      return new AppleMusicError({ message: 'This music is unavailable for your Apple account.' })
    default:
      return new AppleMusicError({
        message: 'Apple Music could not complete this action. Check your account and try again.',
      })
  }
}

export const AppleConnectionLayer = Layer.effect(
  AppleConnection,
  Effect.gen(function* () {
    const state = yield* SubscriptionRef.make(emptyAppleSnapshot)
    const context = yield* Effect.context()
    const runSync = Effect.runSyncWith(context)
    const runCallback = yield* FiberSet.makeRuntime()
    const browser = yield* MusicKitBrowser
    const lock = Semaphore.makeUnsafe(1)
    const sourceIds = new Map<string, string>()
    let music: MusicKitInstance | undefined
    let expiresAt = 0
    let unsubscribe = () => {}

    const publish = () =>
      SubscriptionRef.update(state, (previous) => {
        if (!music) return previous
        const item = music.nowPlayingItem
        const id = item?.attributes?.playParams?.catalogId ?? item?.id ?? null

        return {
          ...previous,
          ready: true,
          connected: music.isAuthorized,
          playing: music.isPlaying,
          currentId: id ? (sourceIds.get(id) ?? id) : null,
          trackName: item?.attributes?.name ?? '',
          canSkip: music.nowPlayingItemIndex < music.queue.length - 1,
        }
      })

    const invoke = <A>(operation: () => Promise<A>) =>
      Effect.tryPromise({ try: operation, catch: parseAppleFailure })

    const prepare = lock.withPermit(
      Effect.gen(function* () {
        if (music) return
        const api = yield* browser.load
        const token = yield* browser.token
        yield* invoke(() =>
          api.configure({
            developerToken: token.token,
            app: { name: 'Goosebumps FM', build: '1' },
          }),
        )
        expiresAt = token.expiresAt
        music = api.getInstance()
        const current = music
        const changed = () => runSync(publish())

        const failed = () =>
          runSync(
            SubscriptionRef.update(state, (previous) => ({
              ...previous,
              error:
                'Apple could not play this music. Check your subscription or open it in Apple Music.',
            })),
          )

        const events = [
          'authorizationStatusDidChange',
          'playbackStateDidChange',
          'nowPlayingItemDidChange',
          'queueItemsDidChange',
        ]

        for (const event of events) current.addEventListener(event, changed)
        current.addEventListener('mediaPlaybackError', failed)

        const pause = () => {
          if (!current.isPlaying) return

          runCallback(invoke(() => current.pause()).pipe(Effect.ignore))
        }

        const stopMix = onMixPlaybackStarted(pause)
        const stopSpotify = onSpotifyBrowserPlaybackStarted(pause)
        unsubscribe = () => {
          stopMix()
          stopSpotify()

          for (const event of events) current.removeEventListener(event, changed)
          current.removeEventListener('mediaPlaybackError', failed)
        }

        yield* publish()
      }),
    )

    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        unsubscribe()

        if (music) {
          const current = music
          yield* invoke(() => current.stop()).pipe(Effect.ignore)
        }

        music = undefined
      }),
    )

    const resolveSong = (current: MusicKitInstance, id: string) =>
      Effect.gen(function* () {
        const result = yield* invoke(() =>
          current.api.music(`/v1/catalog/${current.storefrontId}/songs`, {
            'filter[equivalents]': id,
          }),
        )

        const songs = yield* Schema.decodeUnknownEffect(EquivalentSongs)(result).pipe(
          Effect.mapError(
            () => new AppleMusicError({ message: 'Apple could not resolve this track.' }),
          ),
        )

        const song = songs.data.data[0]

        if (!song)
          return yield* new AppleMusicError({
            message: 'This track is unavailable in your Apple Music region.',
          })

        sourceIds.set(song.id, id)

        return song.id
      })

    const withMusic = <A>(
      operation: (current: MusicKitInstance) => Effect.Effect<A, AppleMusicError>,
    ) =>
      lock.withPermit(
        Effect.gen(function* () {
          const current = music

          if (!current)
            return yield* new AppleMusicError({ message: 'Prepare Apple Music before connecting.' })

          yield* SubscriptionRef.update(state, (snapshot) => ({ ...snapshot, error: '' }))

          return yield* operation(current).pipe(Effect.tap(() => publish()))
        }),
      )

    const ensureFresh = Effect.gen(function* () {
      if ((yield* Clock.currentTimeMillis) >= expiresAt - 60_000)
        return yield* new AppleMusicError({
          message: 'Apple setup expired. Reload this page to reconnect.',
        })

      return undefined
    })

    const authorized = (
      operation: (current: MusicKitInstance) => Effect.Effect<string, AppleMusicError>,
    ) =>
      withMusic((current) =>
        Effect.gen(function* () {
          yield* ensureFresh

          if (!current.isAuthorized)
            return yield* new AppleMusicError({ message: 'Connect Apple Music first.' })

          return yield* operation(current)
        }),
      )

    const entityFor = (url: string) =>
      Effect.gen(function* () {
        const entity = appleMusicEntityFromUrl(url)

        if (!entity)
          return yield* new AppleMusicError({ message: 'This Apple Music link is not supported.' })

        return entity
      })

    const descriptorFor = (current: MusicKitInstance, url: string) =>
      Effect.gen(function* () {
        const entity = yield* entityFor(url)
        const id = entity.kind === 'song' ? yield* resolveSong(current, entity.id) : entity.id

        return { entity, descriptor: { [entity.kind]: id }, id }
      })

    const perform = (operation: AppleOperation) =>
      AppleOperation.match(operation, {
        Prepare: () => prepare.pipe(Effect.as('')),
        Connect: () =>
          withMusic((current) =>
            Effect.gen(function* () {
              yield* ensureFresh
              const user = yield* invoke(() => current.authorize())

              if (!user || !current.isAuthorized)
                return yield* new AppleMusicError({
                  message: 'Apple sign-in was cancelled. You can try again.',
                })

              return 'Apple Music connected.'
            }),
          ),
        Disconnect: () =>
          music
            ? withMusic((current) =>
                Effect.gen(function* () {
                  yield* invoke(() => current.stop())
                  yield* invoke(() => current.unauthorize())
                  yield* SubscriptionRef.set(state, { ...emptyAppleSnapshot, ready: true })

                  return 'Disconnected from Apple Music.'
                }),
              )
            : Effect.succeed(''),
        Pause: () => withMusic((current) => invoke(() => current.pause()).pipe(Effect.as(''))),
        Resume: () =>
          authorized((current) =>
            Effect.gen(function* () {
              notifyAppleBrowserPlaybackStarted()
              yield* invoke(() => current.play())

              return ''
            }),
          ),
        Next: () =>
          authorized((current) =>
            Effect.gen(function* () {
              notifyAppleBrowserPlaybackStarted()
              yield* invoke(() => current.skipToNextItem())

              return ''
            }),
          ),
        Play: ({ url }) =>
          authorized((current) =>
            Effect.gen(function* () {
              const { entity, descriptor } = yield* descriptorFor(current, url)
              const snapshot = yield* SubscriptionRef.get(state)
              notifyAppleBrowserPlaybackStarted()

              if (snapshot.currentId === entity.id) yield* invoke(() => current.play())
              else yield* invoke(() => current.setQueue({ ...descriptor, startPlaying: true }))

              return ''
            }),
          ),
        Queue: ({ url }) =>
          authorized((current) =>
            Effect.gen(function* () {
              const { descriptor } = yield* descriptorFor(current, url)
              yield* invoke(() => current.playLater(descriptor))

              return 'Added to your Apple Music queue.'
            }),
          ),
        Save: ({ url }) =>
          authorized((current) =>
            Effect.gen(function* () {
              const { entity, id } = yield* descriptorFor(current, url)
              const resource = entity.kind === 'song' ? 'songs' : `${entity.kind}s`
              yield* invoke(() =>
                current.api.music(
                  `/v1/me/library?ids[${resource}]=${id}`,
                  {},
                  {
                    fetchOptions: { method: 'POST' },
                  },
                ),
              )
              yield* SubscriptionRef.update(state, (snapshot) => ({
                ...snapshot,
                saved: [...new Set([...snapshot.saved, entity.id])],
              }))

              return 'Added to your Apple library. It may take a moment to appear.'
            }),
          ),
        CreatePlaylist: ({ name, urls }) =>
          authorized((current) =>
            Effect.gen(function* () {
              const ids = yield* Effect.forEach(
                urls,
                (url) =>
                  Effect.gen(function* () {
                    const entity = yield* entityFor(url)

                    if (entity.kind !== 'song')
                      return yield* new AppleMusicError({
                        message: 'This playlist needs exact Apple song links.',
                      })

                    return yield* resolveSong(current, entity.id)
                  }),
                { concurrency: 3 },
              )

              yield* invoke(() =>
                current.api.music(
                  '/v1/me/library/playlists',
                  {},
                  {
                    fetchOptions: {
                      method: 'POST',
                      headers: { 'content-type': 'application/json' },
                      body: JSON.stringify({
                        attributes: { name, isPublic: false },
                        relationships: {
                          tracks: { data: ids.map((id) => ({ id, type: 'songs' })) },
                        },
                      }),
                    },
                  },
                ),
              ).pipe(
                Effect.mapError(
                  () =>
                    new AppleMusicError({
                      message:
                        'Playlist creation could not be confirmed. Check Apple Music before creating another.',
                    }),
                ),
              )

              return `Created “${name}” in Apple Music. It may take a moment to appear.`
            }),
          ),
      })

    return { prepare, perform, snapshots: SubscriptionRef.changes(state) }
  }),
)

export const AppleConnectionLive = AppleConnectionLayer.pipe(Layer.provide(MusicKitBrowserLive))
