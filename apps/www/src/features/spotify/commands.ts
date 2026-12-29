import { Command, Query } from '@effect/ui'
import { Effect, Layer, Match, Predicate, Schema } from 'effect'

import {
  emptyBrowserPlayback,
  SpotifyConnection,
  SpotifyConnectionError,
  SpotifyConnectionLive,
  SpotifyStatus,
  type SpotifyBrowserPlayback,
  type SpotifyDevicesState,
  type SpotifyPlaylistAdded,
  type SpotifyPlaylistSnapshot,
  type SpotifyPlaylistSummary,
} from '../../spotify/connection'
import { SpotifyOperationAction, SpotifyProviderMessage } from './domain'

export class ReadSpotifyStatus extends Query.Service<ReadSpotifyStatus>()(
  'spotify/ReadSpotifyStatus',
  {
    args: { identity: Schema.String, revision: Schema.Number },
    success: SpotifyStatus,
    error: Schema.String,
    staleTime: '30 seconds',
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      SpotifyConnection,
      (connection) => () => connection.status.pipe(Effect.mapError((error) => error.message)),
    ),
  )
}

export class PerformSpotify extends Command.Service<PerformSpotify>()('spotify/PerformSpotify', {
  args: {
    action: SpotifyOperationAction,
    url: Schema.String,
    requestId: Schema.Number,
    identity: Schema.String,
    revision: Schema.Number,
    status: Schema.optional(SpotifyStatus),
    deviceId: Schema.optional(Schema.NullOr(Schema.String)),
    uris: Schema.optional(Schema.Array(Schema.NonEmptyString)),
    attemptKey: Schema.optional(Schema.String),
  },
  success: SpotifyProviderMessage.cases.CompletedOperation,
  invalidates: (args) =>
    ['connect', 'disconnect', 'callback', 'synchronize'].includes(args.action)
      ? [ReadSpotifyStatus.entry({ identity: args.identity, revision: args.revision })]
      : [],
  writes: (result, args) =>
    result.status === null
      ? []
      : [
          ReadSpotifyStatus.set(
            { identity: args.identity, revision: args.revision },
            result.status,
          ),
        ],
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      SpotifyConnection,
      (connection) =>
        ({ action, url, requestId, identity, revision, status, deviceId, uris, attemptKey }) => {
          const operation: Effect.Effect<
            {
              readonly notice: string
              readonly status: typeof SpotifyStatus.Type | null
              readonly openUrl?: string
              readonly devicesState?: typeof SpotifyDevicesState.Type
              readonly browser?: typeof SpotifyBrowserPlayback.Type
              readonly playlists?: ReadonlyArray<SpotifyPlaylistSummary>
              readonly playlistSnapshot?: SpotifyPlaylistSnapshot
              readonly appended?: SpotifyPlaylistAdded
            },
            SpotifyConnectionError
          > = (() => {
            switch (action) {
              case 'connect':
                return connection.connect.pipe(
                  Effect.andThen(connection.status),
                  Effect.map((status) => ({ notice: '', status })),
                )
              case 'disconnect':
                return connection.disconnect.pipe(
                  Effect.map((status) => ({
                    notice: 'Disconnected from Spotify.',
                    status,
                    browser: emptyBrowserPlayback,
                  })),
                )
              case 'callback':
                return connection.completeCallback.pipe(
                  Effect.andThen(connection.status),
                  Effect.map((status) => ({ notice: 'Redirecting…', status })),
                )
              case 'synchronize':
                return status
                  ? Effect.succeed({ notice: '', status })
                  : Effect.fail(
                      new SpotifyConnectionError({
                        message: 'Spotify connection status is missing.',
                      }),
                    )
              case 'load-devices':
                return (
                  connection.devices ??
                  Effect.succeed({
                    devices: [],
                    preferredDeviceId: null,
                    browserSupported: false,
                    browser: emptyBrowserPlayback,
                  })
                ).pipe(
                  Effect.map((devicesState) => ({
                    notice:
                      devicesState.devices.length === 0 && !devicesState.browserSupported
                        ? 'No awake Spotify devices found.'
                        : '',
                    status: null,
                    devicesState,
                    browser: devicesState.browser,
                  })),
                )
              case 'select-device':
                return (
                  connection.selectDevice
                    ? connection.selectDevice(deviceId ?? null)
                    : Effect.succeed({
                        devices: [],
                        preferredDeviceId: deviceId ?? null,
                        browserSupported: false,
                        browser: emptyBrowserPlayback,
                      })
                ).pipe(
                  Effect.map((devicesState) => {
                    const chosen =
                      devicesState.preferredDeviceId === 'browser'
                        ? 'this browser'
                        : (devicesState.devices.find(
                            (device) => device.id === devicesState.preferredDeviceId,
                          )?.name ?? 'automatic selection')

                    return {
                      notice: `Spotify playback target set to ${chosen}.`,
                      status: null,
                      devicesState,
                      browser: devicesState.browser,
                    }
                  }),
                )
              case 'list-playlists':
                return connection.playlists
                  ? connection.playlists.list.pipe(
                      Effect.map((playlists) => ({ notice: '', status: null, playlists })),
                    )
                  : Effect.fail(
                      new SpotifyConnectionError({ message: 'Spotify playlists are unavailable.' }),
                    )
              case 'inspect-playlist':
                return connection.playlists
                  ? connection.playlists.inspect(url).pipe(
                      Effect.map((playlistSnapshot) => ({
                        notice: '',
                        status: null,
                        playlistSnapshot,
                      })),
                    )
                  : Effect.fail(
                      new SpotifyConnectionError({ message: 'Spotify playlists are unavailable.' }),
                    )
              case 'append-playlist':
                return connection.playlists
                  ? connection.playlists.append({ playlistId: url, uris: uris ?? [] }).pipe(
                      Effect.map((appended) => ({
                        notice:
                          appended.uris.length === 0
                            ? 'No tracks were added because the playlist already contains the selected tracks.'
                            : `Added ${appended.uris.length} ${
                                appended.uris.length === 1 ? 'track' : 'tracks'
                              } to your Spotify playlist.`,
                        status: null,
                        appended,
                      })),
                    )
                  : Effect.fail(
                      new SpotifyConnectionError({ message: 'Spotify playlists are unavailable.' }),
                    )
              case 'browser-toggle':
              case 'browser-next':
              case 'browser-disconnect': {
                const browserAction = Match.value(action).pipe(
                  Match.when('browser-toggle', () => 'toggle' as const),
                  Match.when('browser-next', () => 'next' as const),
                  Match.when('browser-disconnect', () => 'disconnect' as const),
                  Match.exhaustive,
                )

                return (
                  connection.browserPlayer
                    ? connection.browserPlayer(browserAction)
                    : Effect.succeed(emptyBrowserPlayback)
                ).pipe(
                  Effect.map((browser) => ({
                    notice:
                      browserAction === 'disconnect' ? 'Disconnected browser Spotify player.' : '',
                    status: null,
                    browser,
                  })),
                )
              }

              default:
                return connection.playback({ action, url }).pipe(
                  Effect.map((result) =>
                    Predicate.isString(result)
                      ? { notice: result, status: null }
                      : {
                          notice: result.notice,
                          status: null,
                          ...(result.openUrl === undefined ? null : { openUrl: result.openUrl }),
                          ...(result.browser === undefined ? null : { browser: result.browser }),
                        },
                  ),
                )
            }
          })()

          return operation.pipe(
            Effect.match({
              onSuccess: ({
                notice,
                status,
                openUrl,
                devicesState,
                browser,
                playlists,
                playlistSnapshot,
                appended,
              }) =>
                SpotifyProviderMessage.CompletedOperation({
                  requestId,
                  identity,
                  revision,
                  notice,
                  status,
                  ...(openUrl === undefined ? null : { openUrl }),
                  ...(devicesState === undefined ? null : { devicesState }),
                  ...(browser === undefined ? null : { browser }),
                  ...(playlists === undefined ? null : { playlists }),
                  ...(playlistSnapshot === undefined ? null : { playlistSnapshot }),
                  ...(appended === undefined ? null : { appended }),
                }),
              onFailure: (error) =>
                SpotifyProviderMessage.CompletedOperation({
                  requestId,
                  identity,
                  revision,
                  status: null,
                  notice: error.message,
                  recovery: error.recovery,
                  ...(error.openUrl === undefined ? null : { openUrl: error.openUrl }),
                  ...(attemptKey === undefined ? null : { playlistAttempt: attemptKey }),
                  ...(error.writeOutcome === undefined
                    ? null
                    : { writeOutcome: error.writeOutcome }),
                  failed: true,
                }),
            }),
          )
        },
    ),
  )
}

export const WaitBeforeSpotifyToastDismissal = Command.make(
  'WaitBeforeSpotifyToastDismissal',
  { args: { id: Schema.Number, millis: Schema.Number } },
  ({ id, millis }) =>
    Effect.sleep(`${millis} millis`).pipe(Effect.as(SpotifyProviderMessage.DismissedToast({ id }))),
)

export const StartSpotifyClient = Command.make(
  'StartSpotifyClient',
  { args: { identity: Schema.String, revision: Schema.Number } },
  (args) =>
    ReadSpotifyStatus.invalidate(args).pipe(Effect.as(SpotifyProviderMessage.StartedClient())),
)

export const spotifyCommandsLayer = Layer.mergeAll(
  ReadSpotifyStatus.layer,
  PerformSpotify.layer,
).pipe(Layer.provide(SpotifyConnectionLive))
