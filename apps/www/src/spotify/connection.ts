import { Context, Data, Effect, Layer, Schema } from 'effect'

export const SpotifyStatus = Schema.Struct({
  connected: Schema.Boolean,
  name: Schema.String,
})

export const SpotifyDeviceOption = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  type: Schema.String,
  active: Schema.Boolean,
})

export const SpotifyBrowserPlayback = Schema.Struct({
  ready: Schema.Boolean,
  deviceId: Schema.NullOr(Schema.String),
  paused: Schema.Boolean,
  trackName: Schema.NullOr(Schema.String),
  artistName: Schema.NullOr(Schema.String),
})

export const emptyBrowserPlayback: typeof SpotifyBrowserPlayback.Type = {
  ready: false,
  deviceId: null,
  paused: true,
  trackName: null,
  artistName: null,
}

export const SpotifyDevicesState = Schema.Struct({
  devices: Schema.Array(SpotifyDeviceOption),
  preferredDeviceId: Schema.NullOr(Schema.String),
  browserSupported: Schema.Boolean,
  browser: SpotifyBrowserPlayback,
})

export type SpotifyPlaybackResult =
  | string
  | {
      readonly notice: string
      readonly openUrl?: string
      readonly browser?: typeof SpotifyBrowserPlayback.Type
    }

export type SpotifyBrowserAction = 'toggle' | 'pause' | 'next' | 'previous' | 'disconnect'

export const disconnected = { connected: false, name: '' }

export class SpotifyConnectionError extends Data.TaggedError('SpotifyConnectionError')<{
  readonly message: string
  readonly recovery?: 'reload'
  readonly openUrl?: string
}> {}

export class SpotifyConnection extends Context.Service<
  SpotifyConnection,
  {
    readonly status: Effect.Effect<typeof SpotifyStatus.Type, SpotifyConnectionError>
    readonly playback: (input: {
      readonly url: string
      readonly action: 'play' | 'queue' | 'save'
    }) => Effect.Effect<SpotifyPlaybackResult, SpotifyConnectionError>
    readonly connect: Effect.Effect<void, SpotifyConnectionError>
    readonly disconnect: Effect.Effect<typeof SpotifyStatus.Type, SpotifyConnectionError>
    readonly completeCallback: Effect.Effect<void, SpotifyConnectionError>
    readonly devices?: Effect.Effect<typeof SpotifyDevicesState.Type, SpotifyConnectionError>
    readonly selectDevice?: (
      deviceId: string | null,
    ) => Effect.Effect<typeof SpotifyDevicesState.Type, SpotifyConnectionError>
    readonly browserPlayer?: (
      action: SpotifyBrowserAction,
    ) => Effect.Effect<typeof SpotifyBrowserPlayback.Type, SpotifyConnectionError>
  }
>()('@gbfm/www/SpotifyConnection') {}

// Neither download nor acquire the optional SDK until a Spotify operation runs.
const withConnection = <A>(
  operation: (connection: SpotifyConnection['Service']) => Effect.Effect<A, SpotifyConnectionError>,
) =>
  Effect.tryPromise({
    try: () => import('./runtime'),
    catch: () =>
      new SpotifyConnectionError({
        message: 'Spotify could not load. Reload this page and try again.',
        recovery: 'reload',
      }),
  }).pipe(
    Effect.flatMap(({ browserConnectionLayer }) =>
      SpotifyConnection.pipe(
        Effect.flatMap(operation),
        // oxlint-disable-next-line effecttsgo/strict-effect-provide -- This browser adapter owns the third-party SDK's acquisition boundary.
        Effect.provide(browserConnectionLayer),
      ),
    ),
    Effect.catchDefect(() =>
      Effect.fail(
        new SpotifyConnectionError({
          message: 'Spotify is unavailable. Check site storage and try again.',
        }),
      ),
    ),
  )

export const SpotifyConnectionLive = Layer.succeed(SpotifyConnection, {
  status: withConnection((connection) => connection.status),
  playback: (input) => withConnection((connection) => connection.playback(input)),
  connect: withConnection((connection) => connection.connect),
  disconnect: withConnection((connection) => connection.disconnect),
  completeCallback: withConnection((connection) => connection.completeCallback),
  devices: withConnection((connection) =>
    connection.devices
      ? connection.devices
      : Effect.succeed({
          devices: [],
          preferredDeviceId: null,
          browserSupported: false,
          browser: emptyBrowserPlayback,
        }),
  ),
  selectDevice: (deviceId) =>
    withConnection((connection) =>
      connection.selectDevice
        ? connection.selectDevice(deviceId)
        : Effect.succeed({
            devices: [],
            preferredDeviceId: deviceId,
            browserSupported: false,
            browser: emptyBrowserPlayback,
          }),
    ),
  browserPlayer: (action) =>
    withConnection((connection) =>
      connection.browserPlayer
        ? connection.browserPlayer(action)
        : Effect.succeed(emptyBrowserPlayback),
    ),
})
