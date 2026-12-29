import {
  createSpotifyBrowserPlayer,
  exchangeSpotifyPkceCodeEffect,
  fetchSpotifyProfileEffect,
  getValidSpotifyAuthSessionEffect,
  isDefiniteSpotifyRejection,
  isSpotifyForbidden,
  isSpotifyNoActiveDevice,
  isSpotifyNotFound,
  isSpotifyPremiumRequired,
  isSpotifyRateLimited,
  isWebPlaybackSdkSupported,
  listSpotifyDevicesEffect,
  logoutSpotifyEffect,
  pickSpotifyPlaybackTarget,
  playSpotifyEntityEffect,
  queueSpotifyEntityEffect,
  readAuthorizationCallback,
  readPreferredSpotifyDevice,
  saveSpotifyEntityEffect,
  SPOTIFY_BROWSER_DEVICE_PREFERENCE,
  SpotifyBrowser,
  spotifyEntityFromUrl,
  spotifyErrorMessage,
  SPOTIFY_WEB_SCOPES,
  SpotifyWebPlayerError,
  startSpotifyPkceLoginEffect,
  transferSpotifyPlaybackEffect,
  writePreferredSpotifyDevice,
  type SpotifyRequestError,
  type SpotifyWebPlayerController,
  type SpotifyWebPlayerSnapshot,
} from '@gbfm/spotify'
import { Effect, Layer, Option, Result, Schema } from 'effect'

import {
  notifySpotifyBrowserPlaybackStarted,
  onAppleBrowserPlaybackStarted,
  onMixPlaybackStarted,
} from './audio-coordination'
import {
  disconnected,
  emptyBrowserPlayback,
  SpotifyConnection,
  SpotifyConnectionError,
  type SpotifyBrowserPlayback,
  type SpotifyDevicesState,
} from './connection'
import { spotifyHttpClientLayer } from './http-client'
import {
  clearPlaylistWriteIntent,
  playlistWriteJournalState,
  recordPlaylistWriteIntent,
} from './playlist-journal'

const stateKey = 'gbfm:spotify-oauth-state'

const returnKey = 'gbfm:spotify-return-path'

const callbackPath = '/spotify/callback'

const WEB_PREFERRED_TYPES = ['Computer', 'Smartphone'] as const

const NO_ACTIVE_DEVICE_NOTICE =
  'No active Spotify device. Open Spotify, start playback on a device, then try again.'

const BROWSER_FALLBACK_NOTICE = 'No active Spotify device. Open Spotify to play this.'

export const safeReturnPath = (path: string | null) => {
  if (!path || !path.startsWith('/') || path.startsWith('//') || path.includes('\\'))
    return '/dashboard/integrations'
  const url = new URL(path, 'https://gbfm.invalid')

  return url.origin === 'https://gbfm.invalid' && url.pathname !== callbackPath
    ? `${url.pathname}${url.search}${url.hash}`
    : '/dashboard/integrations'
}

/** Consume state before exchanging the code; failed and replayed callbacks cannot reuse it. */
export const consumeCallback = (url: URL, storage: Pick<Storage, 'getItem' | 'removeItem'>) => {
  const expected = storage.getItem(stateKey)
  const destination = safeReturnPath(storage.getItem(returnKey))
  storage.removeItem(stateKey)
  storage.removeItem(returnKey)
  const callback = readAuthorizationCallback(url)

  if (callback.error || !callback.code || !callback.state || callback.state !== expected)
    return null

  return { code: callback.code, destination }
}

const boundary = <A>(operation: () => A) =>
  Effect.try({
    try: operation,
    catch: () =>
      new SpotifyConnectionError({
        message: 'Browser storage is unavailable. Allow site storage and try again.',
      }),
  })

export const toBrowserPlayback = (
  snapshot: SpotifyWebPlayerSnapshot,
): typeof SpotifyBrowserPlayback.Type => ({
  ready: snapshot.status === 'ready' && snapshot.deviceId !== null,
  deviceId: snapshot.deviceId,
  paused: snapshot.paused,
  trackName: snapshot.track?.name ?? null,
  artistName:
    snapshot.track && snapshot.track.artists.length > 0
      ? snapshot.track.artists.map((artist) => artist.name).join(', ')
      : null,
})

let sharedBrowserPlayer: SpotifyWebPlayerController | null = null

let sharedBrowserPlayerUnsubscribeMix: (() => void) | null = null

let pagehideInstalled = false

const releaseSharedBrowserPlayer = () => {
  sharedBrowserPlayerUnsubscribeMix?.()
  sharedBrowserPlayerUnsubscribeMix = null
  const current = sharedBrowserPlayer
  sharedBrowserPlayer = null

  return current ? current.disconnect() : Effect.void
}

const getSharedBrowserPlayer = (spotify: SpotifyBrowser['Service']): SpotifyWebPlayerController => {
  if (sharedBrowserPlayer) return sharedBrowserPlayer

  const controller = createSpotifyBrowserPlayer(spotify, {
    name: 'Goosebumps FM',
    enableMediaSession: true,
  })

  sharedBrowserPlayer = controller
  sharedBrowserPlayerUnsubscribeMix = onMixPlaybackStarted(() => {
    const current = controller.getSnapshot()

    if (current.status === 'ready' && !current.paused) {
      void Effect.runPromise(controller.pause().pipe(Effect.ignore))
    }
  })
  const unsubscribeMix = sharedBrowserPlayerUnsubscribeMix

  const unsubscribeApple = onAppleBrowserPlaybackStarted(() => {
    void Effect.runPromise(controller.pause().pipe(Effect.ignore))
  })

  sharedBrowserPlayerUnsubscribeMix = () => {
    unsubscribeMix()
    unsubscribeApple()
  }

  if (!pagehideInstalled && typeof window !== 'undefined') {
    pagehideInstalled = true
    window.addEventListener('pagehide', () => {
      void Effect.runPromise(releaseSharedBrowserPlayer())
    })
  }

  return controller
}

export interface SpotifyConnectionRuntimeDependencies {
  readonly storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
  readonly getBrowserPlayer?: (spotify: SpotifyBrowser['Service']) => SpotifyWebPlayerController
  readonly releaseBrowserPlayer?: () => Effect.Effect<void>
  readonly isBrowserPlaybackSupported?: () => boolean
}

export const makeSpotifyConnectionLayer = (
  dependencies: SpotifyConnectionRuntimeDependencies = {},
) =>
  Layer.effect(
    SpotifyConnection,
    Effect.gen(function* () {
      const spotify = yield* SpotifyBrowser
      const getStorage = () => dependencies.storage ?? localStorage
      const getPlayer = () => (dependencies.getBrowserPlayer ?? getSharedBrowserPlayer)(spotify)

      const releasePlayer = () =>
        dependencies.releaseBrowserPlayer
          ? dependencies.releaseBrowserPlayer()
          : releaseSharedBrowserPlayer()

      const browserSupported = () =>
        dependencies.isBrowserPlaybackSupported
          ? dependencies.isBrowserPlaybackSupported()
          : isWebPlaybackSdkSupported()

      const readPreferred = () =>
        boundary(() => readPreferredSpotifyDevice(getStorage())).pipe(
          Effect.catch(() => Effect.succeed(null)),
        )

      const writePreferred = (deviceId: string | null) =>
        boundary(() => writePreferredSpotifyDevice(getStorage(), deviceId))

      const readBrowserSnapshot = (): typeof SpotifyBrowserPlayback.Type => {
        if (dependencies.getBrowserPlayer) return toBrowserPlayback(getPlayer().getSnapshot())

        return sharedBrowserPlayer
          ? toBrowserPlayback(sharedBrowserPlayer.getSnapshot())
          : emptyBrowserPlayback
      }

      const loadDevicesState = (): Effect.Effect<
        typeof SpotifyDevicesState.Type,
        SpotifyConnectionError
      > =>
        Effect.gen(function* () {
          const session = yield* getValidSpotifyAuthSessionEffect()

          if (!session)
            return yield* Effect.fail(
              new SpotifyConnectionError({
                message: 'Connect Spotify to view playback devices.',
              }),
            )

          const devices = yield* listSpotifyDevicesEffect()
          const preferredDeviceId = yield* readPreferred()

          return {
            devices: devices.map((device) => ({
              id: device.id,
              name: device.name,
              type: device.type,
              active: device.is_active,
            })),
            preferredDeviceId,
            browserSupported: browserSupported(),
            browser: readBrowserSnapshot(),
          }
        }).pipe(
          Effect.provideService(SpotifyBrowser, spotify),
          Effect.mapError((error) =>
            error instanceof SpotifyConnectionError
              ? error
              : new SpotifyConnectionError({
                  message: 'Could not load Spotify devices. Try again.',
                }),
          ),
        )

      const playInBrowser = (entity: NonNullable<ReturnType<typeof spotifyEntityFromUrl>>) =>
        Effect.gen(function* () {
          const player = getPlayer()
          const deviceId = yield* player.connect()
          yield* player.activateElement()
          notifySpotifyBrowserPlaybackStarted()
          yield* playSpotifyEntityEffect(entity, deviceId)

          return {
            notice: 'Playing in this browser.',
            browser: toBrowserPlayback(player.getSnapshot()),
          }
        }).pipe(Effect.provideService(SpotifyBrowser, spotify))

      const status = getValidSpotifyAuthSessionEffect().pipe(
        Effect.flatMap((session) =>
          session
            ? fetchSpotifyProfileEffect().pipe(
                Effect.map((profile) => ({
                  connected: true,
                  id: profile.id,
                  name: profile.display_name ?? profile.id,
                })),
              )
            : Effect.succeed(disconnected),
        ),
        Effect.provideService(SpotifyBrowser, spotify),
        Effect.mapError(
          () =>
            new SpotifyConnectionError({
              message: 'Could not read Spotify session. Try connecting again.',
            }),
        ),
      )

      const playlistReadFailure = (error: SpotifyRequestError, subject: string) => {
        let message = `Could not load ${subject}. Try again.`

        if (isSpotifyForbidden(error)) message = `Reconnect Spotify to allow reading ${subject}.`
        else if (isSpotifyNotFound(error)) message = 'This Spotify playlist could not be found.'
        else if (isSpotifyRateLimited(error))
          message = 'Spotify rate-limited this request. Try again shortly.'

        return new SpotifyConnectionError({ message })
      }

      const playlistAppendFailure = (error: SpotifyRequestError) => {
        if (isDefiniteSpotifyRejection(error)) {
          let message = 'Spotify rejected this playlist update. No tracks were added.'

          if (isSpotifyForbidden(error))
            message =
              'Spotify did not allow changes to this playlist. Choose a playlist you own in Spotify.'
          else if (isSpotifyNotFound(error)) message = 'This Spotify playlist could not be found.'
          else if (isSpotifyRateLimited(error))
            message = 'Spotify rate-limited this request. Try again shortly.'

          return new SpotifyConnectionError({ message })
        }

        return new SpotifyConnectionError({
          message:
            'Playlist update could not be confirmed. Check the playlist in Spotify before trying again.',
          writeOutcome: 'unknown',
        })
      }

      const playlistItemUri = Schema.Struct({ uri: Schema.String })

      const listPlaylists = Effect.gen(function* () {
        const session = yield* getValidSpotifyAuthSessionEffect().pipe(
          Effect.provideService(SpotifyBrowser, spotify),
          Effect.mapError(
            () =>
              new SpotifyConnectionError({
                message: 'Connect Spotify to choose a playlist.',
              }),
          ),
        )

        if (!session)
          return yield* new SpotifyConnectionError({
            message: 'Connect Spotify to choose a playlist.',
          })

        const profile = yield* fetchSpotifyProfileEffect().pipe(
          Effect.provideService(SpotifyBrowser, spotify),
          Effect.mapError((error) => playlistReadFailure(error, 'your Spotify playlists')),
        )

        const playlists: Array<{
          id: string
          name: string
          ownerName: string
          trackCount: number
          collaborative: boolean
          owned: boolean
        }> = []

        let offset = 0

        while (true) {
          const page = yield* spotify.playlists.getMyPlaylists({ limit: 50, offset }).pipe(
            Effect.provideService(SpotifyBrowser, spotify),
            Effect.mapError((error) => playlistReadFailure(error, 'your Spotify playlists')),
          )

          for (const item of page.items) {
            if (item.owner.id !== profile.id) continue

            playlists.push({
              id: item.id,
              name: item.name,
              ownerName: item.owner.display_name ?? item.owner.id,
              trackCount: item.tracks.total,
              collaborative: item.collaborative === true,
              owned: true,
            })
          }

          if (!page.next || page.items.length === 0) break
          offset += page.items.length
        }

        return playlists
      })

      const readPlaylistUris = (playlistId: string) =>
        Effect.gen(function* () {
          const session = yield* getValidSpotifyAuthSessionEffect().pipe(
            Effect.provideService(SpotifyBrowser, spotify),
            Effect.mapError(
              () =>
                new SpotifyConnectionError({
                  message: 'Connect Spotify to check a playlist.',
                }),
            ),
          )

          if (!session)
            return yield* new SpotifyConnectionError({
              message: 'Connect Spotify to check a playlist.',
            })

          const uris: Array<string> = []
          let offset = 0

          while (true) {
            const page = yield* spotify.playlists
              .getPlaylistItems(playlistId, { limit: 100, offset })
              .pipe(
                Effect.provideService(SpotifyBrowser, spotify),
                Effect.mapError((error) => playlistReadFailure(error, 'this Spotify playlist')),
              )

            for (const item of page.items) {
              const uri = Option.getOrUndefined(
                Schema.decodeUnknownOption(playlistItemUri)(item.track),
              )?.uri

              if (uri) uris.push(uri)
            }

            if (!page.next || page.items.length === 0) break
            offset += page.items.length
          }

          return { playlistId, uris }
        })

      const inspectPlaylist = readPlaylistUris

      const journalStorage = () => {
        try {
          return dependencies.storage ?? globalThis.localStorage ?? null
        } catch {
          return null
        }
      }

      const appendPlaylist = (input: {
        readonly playlistId: string
        readonly uris: ReadonlyArray<string>
      }) =>
        Effect.gen(function* () {
          const uris = [...new Set(input.uris)]

          if (uris.length === 0)
            return yield* new SpotifyConnectionError({
              message: 'Select at least one Spotify track before updating a playlist.',
            })

          if (uris.some((uri) => spotifyEntityFromUrl(uri)?.kind !== 'track'))
            return yield* new SpotifyConnectionError({
              message: 'Only exact Spotify track links can be added to a playlist.',
            })

          if (uris.length > 100)
            return yield* new SpotifyConnectionError({
              message: 'Spotify accepts up to 100 tracks per playlist update.',
            })

          const session = yield* getValidSpotifyAuthSessionEffect().pipe(
            Effect.provideService(SpotifyBrowser, spotify),
            Effect.mapError(
              () =>
                new SpotifyConnectionError({
                  message: 'Connect Spotify to update a playlist.',
                }),
            ),
          )

          if (!session)
            return yield* new SpotifyConnectionError({
              message: 'Connect Spotify to update a playlist.',
            })

          const profile = yield* fetchSpotifyProfileEffect().pipe(
            Effect.provideService(SpotifyBrowser, spotify),
            Effect.mapError(
              () =>
                new SpotifyConnectionError({
                  message: 'Could not confirm your Spotify account. No tracks were added.',
                }),
            ),
          )

          const storage = journalStorage()
          const journalState = playlistWriteJournalState(storage, profile.id, input.playlistId)

          if (journalState === 'unavailable')
            return yield* new SpotifyConnectionError({
              message: 'Browser storage is unavailable. Playlist updates are disabled.',
            })

          if (journalState === 'blocked')
            return yield* new SpotifyConnectionError({
              message:
                'Playlist updates for this Spotify playlist are blocked because a previous update could not be confirmed. Check Spotify before clearing the saved write record.',
              writeOutcome: 'unknown',
            })

          const snapshot = yield* readPlaylistUris(input.playlistId)
          const existing = new Set(snapshot.uris)
          const missing = uris.filter((uri) => !existing.has(uri))

          if (missing.length === 0)
            return {
              playlistId: input.playlistId,
              uris: [],
              snapshot,
            }

          if (
            !recordPlaylistWriteIntent(storage, {
              accountId: profile.id,
              playlistId: input.playlistId,
              uris: missing,
            })
          )
            return yield* new SpotifyConnectionError({
              message: 'Browser storage is unavailable. Playlist updates are disabled.',
            })

          const result = yield* spotify.playlists
            .addItemsToPlaylist(input.playlistId, missing)
            .pipe(Effect.provideService(SpotifyBrowser, spotify), Effect.result)

          if (Result.isFailure(result)) {
            const error = playlistAppendFailure(result.failure)

            if (error.writeOutcome === 'unknown') return yield* error

            if (!clearPlaylistWriteIntent(storage, profile.id, input.playlistId))
              return yield* new SpotifyConnectionError({
                message:
                  'Spotify rejected the playlist update, but the local write record could not be cleared. No tracks were added.',
                writeOutcome: 'unknown',
              })

            return yield* error
          }

          if (!clearPlaylistWriteIntent(storage, profile.id, input.playlistId))
            return yield* new SpotifyConnectionError({
              message:
                'Tracks were added, but the local write record could not be cleared. Check Spotify before trying again.',
              writeOutcome: 'unknown',
            })

          return {
            playlistId: input.playlistId,
            uris: missing,
            snapshot: { playlistId: input.playlistId, uris: [...snapshot.uris, ...missing] },
          }
        })

      return {
        status,
        devices: loadDevicesState(),
        playlists: {
          list: listPlaylists,
          inspect: inspectPlaylist,
          append: appendPlaylist,
        },
        selectDevice: (deviceId) =>
          Effect.gen(function* () {
            yield* writePreferred(deviceId)

            if (deviceId === SPOTIFY_BROWSER_DEVICE_PREFERENCE && browserSupported()) {
              const player = getPlayer()

              const browserDeviceId = yield* player.connect().pipe(
                Effect.mapError(
                  (error) =>
                    new SpotifyConnectionError({
                      message:
                        error.reason === 'account'
                          ? 'Spotify Premium is required to play in this browser.'
                          : error.message,
                    }),
                ),
              )

              yield* player.activateElement()

              const currentDevices = yield* listSpotifyDevicesEffect().pipe(
                Effect.catch(() => Effect.succeed([])),
              )

              if (
                currentDevices.some((device) => device.is_active && device.id !== browserDeviceId)
              ) {
                notifySpotifyBrowserPlaybackStarted()
                yield* transferSpotifyPlaybackEffect(browserDeviceId, false).pipe(
                  Effect.catch(() => Effect.void),
                )
              }
            } else if (deviceId !== null) {
              const currentDevices = yield* listSpotifyDevicesEffect().pipe(
                Effect.catch(() => Effect.succeed([])),
              )

              if (currentDevices.some((device) => device.is_active && device.id !== deviceId)) {
                yield* transferSpotifyPlaybackEffect(deviceId).pipe(Effect.catch(() => Effect.void))
              }
            }

            return yield* loadDevicesState()
          }).pipe(Effect.provideService(SpotifyBrowser, spotify)),
        browserPlayer: (action) =>
          Effect.gen(function* () {
            if (action === 'disconnect') {
              yield* releasePlayer()

              return emptyBrowserPlayback
            }

            const player = getPlayer()

            if (action === 'toggle') {
              if (player.getSnapshot().paused) notifySpotifyBrowserPlaybackStarted()
              yield* player.activateElement()
              yield* player.togglePlay()
            } else if (action === 'pause') {
              yield* player.pause()
            } else if (action === 'next') {
              yield* player.nextTrack()
            } else {
              yield* player.previousTrack()
            }

            return toBrowserPlayback(player.getSnapshot())
          }).pipe(
            Effect.mapError((error) =>
              error instanceof SpotifyConnectionError
                ? error
                : new SpotifyConnectionError({
                    message: error.message,
                  }),
            ),
          ),
        playback: ({ url, action }) =>
          Effect.gen(function* () {
            const entity = spotifyEntityFromUrl(url)

            if (!entity)
              return yield* Effect.fail(
                new SpotifyConnectionError({ message: 'Unsupported Spotify link.' }),
              )
            const session = yield* getValidSpotifyAuthSessionEffect()

            if (!session)
              return yield* Effect.fail(
                new SpotifyConnectionError({
                  message: 'Connect Spotify to play, queue or save music.',
                }),
              )

            if (action === 'save') {
              const saved = yield* saveSpotifyEntityEffect(entity)

              return saved
                ? 'Saved to your Spotify library.'
                : 'Playlists cannot be saved to your library from here.'
            }

            const preferredDeviceId = yield* readPreferred()

            if (action === 'play') {
              if (preferredDeviceId === SPOTIFY_BROWSER_DEVICE_PREFERENCE && browserSupported()) {
                return yield* playInBrowser(entity).pipe(
                  Effect.catchIf(
                    (error): error is SpotifyWebPlayerError =>
                      error instanceof SpotifyWebPlayerError,
                    (error) =>
                      Effect.fail(
                        new SpotifyConnectionError({
                          message:
                            error.reason === 'account'
                              ? 'Spotify Premium is required to play music here.'
                              : BROWSER_FALLBACK_NOTICE,
                          openUrl: url,
                        }),
                      ),
                  ),
                )
              }

              const devices = yield* spotify.player.getMyDevices()

              const target = pickSpotifyPlaybackTarget(devices, {
                ...(preferredDeviceId ? { preferredDeviceId } : null),
                preferredTypes: WEB_PREFERRED_TYPES,
              })

              if (target) {
                const browserSnapshot = readBrowserSnapshot()

                if (browserSnapshot.deviceId && target.id === browserSnapshot.deviceId) {
                  const player = getPlayer()
                  yield* player.activateElement()
                  notifySpotifyBrowserPlaybackStarted()
                  yield* playSpotifyEntityEffect(entity, target.id)

                  return {
                    notice: 'Playing in this browser.',
                    browser: toBrowserPlayback(player.getSnapshot()),
                  }
                }

                yield* playSpotifyEntityEffect(entity, target.id)

                return target.active
                  ? 'Playing on your active Spotify device.'
                  : `Playing on ${target.name}.`
              }

              if (browserSupported()) {
                return yield* playInBrowser(entity).pipe(
                  Effect.catchIf(
                    (error): error is SpotifyWebPlayerError =>
                      error instanceof SpotifyWebPlayerError,
                    (error) =>
                      error.reason === 'account'
                        ? Effect.fail(
                            new SpotifyConnectionError({
                              message: 'Spotify Premium is required to play music here.',
                              openUrl: url,
                            }),
                          )
                        : Effect.succeed({
                            notice: BROWSER_FALLBACK_NOTICE,
                            openUrl: url,
                          }),
                  ),
                )
              }

              return {
                notice: BROWSER_FALLBACK_NOTICE,
                openUrl: url,
              }
            }

            const devices = yield* spotify.player.getMyDevices()

            const target = pickSpotifyPlaybackTarget(devices, {
              ...(preferredDeviceId ? { preferredDeviceId } : null),
              preferredTypes: WEB_PREFERRED_TYPES,
            })

            if (!target?.active) {
              return {
                notice: NO_ACTIVE_DEVICE_NOTICE,
                openUrl: url,
              }
            }

            const count = yield* queueSpotifyEntityEffect(entity, target.id)

            return count === 0
              ? 'No playable tracks found.'
              : `Added ${count} ${count === 1 ? 'track' : 'tracks'} to your Spotify queue.`
          }).pipe(
            Effect.provideService(SpotifyBrowser, spotify),
            Effect.mapError((error) => {
              if (error instanceof SpotifyConnectionError) return error

              if (action === 'save' && isSpotifyForbidden(error))
                return new SpotifyConnectionError({
                  message: 'Reconnect Spotify to allow saving to your library.',
                })

              if (isSpotifyNoActiveDevice(error))
                return new SpotifyConnectionError({
                  message: NO_ACTIVE_DEVICE_NOTICE,
                  openUrl: url,
                })

              if (isSpotifyPremiumRequired(error))
                return new SpotifyConnectionError({
                  message: 'Spotify Premium is required to control playback.',
                  openUrl: url,
                })

              return new SpotifyConnectionError({
                message:
                  spotifyErrorMessage(error) === 'No active Spotify device'
                    ? NO_ACTIVE_DEVICE_NOTICE
                    : 'Spotify could not complete this action. Check your Premium account and device, then try again. Queue actions may have partially completed.',
              })
            }),
          ),
        connect: Effect.gen(function* () {
          const state = yield* boundary(() => crypto.randomUUID())

          const authorization = yield* startSpotifyPkceLoginEffect(
            SPOTIFY_WEB_SCOPES,
            `${location.origin}${callbackPath}`,
          )

          yield* boundary(() => {
            sessionStorage.setItem(stateKey, state)
            sessionStorage.setItem(returnKey, `${location.pathname}${location.search}`)
            const url = new URL(authorization)
            url.searchParams.set('state', state)
            location.assign(url.href)
          })
        }).pipe(
          Effect.provideService(SpotifyBrowser, spotify),
          Effect.mapError(
            () =>
              new SpotifyConnectionError({
                message: 'Could not start Spotify login. Check browser storage and try again.',
              }),
          ),
        ),
        disconnect: Effect.gen(function* () {
          yield* releasePlayer()
          yield* writePreferred(null).pipe(Effect.catch(() => Effect.void))
          yield* logoutSpotifyEffect()

          return disconnected
        }).pipe(
          Effect.provideService(SpotifyBrowser, spotify),
          Effect.mapError(
            () => new SpotifyConnectionError({ message: 'Could not disconnect Spotify.' }),
          ),
        ),
        completeCallback: Effect.gen(function* () {
          const callback = yield* boundary(() => {
            const url = new URL(location.href)
            history.replaceState(history.state, '', callbackPath)

            return consumeCallback(url, sessionStorage)
          })

          const validated = yield* callback
            ? Effect.succeed(callback)
            : Effect.fail(
                new SpotifyConnectionError({
                  message:
                    'Spotify authorization is missing, expired, or invalid. Connect again from settings.',
                }),
              )

          yield* exchangeSpotifyPkceCodeEffect(validated.code).pipe(
            Effect.mapError(
              () =>
                new SpotifyConnectionError({
                  message: 'Spotify could not complete authorization. Connect again from settings.',
                }),
            ),
          )
          yield* boundary(() => location.replace(validated.destination))
        }).pipe(Effect.provideService(SpotifyBrowser, spotify)),
      }
    }),
  )

export const browserConnectionLayer = makeSpotifyConnectionLayer().pipe(
  Layer.provide(
    Layer.suspend(() =>
      SpotifyBrowser.layer({
        clientId: import.meta.env.VITE_SPOTIFY_CLIENT_ID ?? '',
        redirectUri: `${location.origin}${callbackPath}`,
        session: { sessionStorage, localStorage, history },
        httpClientLayer: spotifyHttpClientLayer,
      }),
    ),
  ),
)
