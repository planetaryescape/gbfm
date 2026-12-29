import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import {
  SpotifyBrowserPlayback,
  SpotifyDevicesState,
  SpotifyPlaylistAdded,
  SpotifyPlaylistSnapshot,
  SpotifyPlaylistSummary,
  SpotifyStatus,
} from '../../spotify/connection'

export const SpotifyAction = Schema.Literals(['connect', 'play', 'queue', 'save'])

export const SpotifyBrowserControlAction = Schema.Literals(['toggle', 'next', 'disconnect'])

export const SpotifyOperationAction = Schema.Literals([
  'connect',
  'play',
  'queue',
  'save',
  'disconnect',
  'callback',
  'synchronize',
  'load-devices',
  'select-device',
  'browser-toggle',
  'browser-next',
  'browser-disconnect',
  'list-playlists',
  'inspect-playlist',
  'append-playlist',
])

export const SpotifyToastNotice = Schema.Struct({
  id: Schema.Number,
  text: Schema.String,
  failed: Schema.Boolean,
  recovery: Schema.optional(Schema.Literal('reload')),
  openUrl: Schema.optional(Schema.String),
})

export const SpotifyProviderProps = Schema.Struct({ identity: Schema.String })

export const SpotifyProviderModel = Schema.Struct({
  interactive: Schema.Boolean,
  identity: Schema.String,
  revision: Schema.Number,
  operationId: Schema.Number,
  operation: Schema.NullOr(
    Schema.Struct({
      action: SpotifyOperationAction,
      url: Schema.String,
      requestId: Schema.Number,
      identity: Schema.String,
      revision: Schema.Number,
      uris: Schema.optional(Schema.Array(Schema.NonEmptyString)),
      attemptKey: Schema.optional(Schema.String),
    }),
  ),
  target: Schema.NullOr(Schema.String),
  notice: Schema.String,
  recovery: Schema.optional(Schema.Literal('reload')),
  toast: Schema.optional(Schema.NullOr(SpotifyToastNotice)),
  devicesState: Schema.optional(Schema.NullOr(SpotifyDevicesState)),
  browser: Schema.optional(Schema.NullOr(SpotifyBrowserPlayback)),
  failed: Schema.Boolean,
  playlists: Schema.NullOr(Schema.Array(SpotifyPlaylistSummary)),
  playlistSnapshot: Schema.NullOr(SpotifyPlaylistSnapshot),
  playlistUncertain: Schema.Array(Schema.String),
  playlistNotice: Schema.String,
  playlistFailed: Schema.Boolean,
})

export const SpotifyProviderMessage = UiSchema.TaggedEnum({
  StartedClient: {},
  ChangedIdentity: {},
  RequestedPlayback: { action: SpotifyAction, url: Schema.String },
  RequestedDisconnect: {},
  RequestedCompleteCallback: {},
  RequestedRefreshStatus: {},
  RequestedLoadDevices: {},
  RequestedSelectDevice: { deviceId: Schema.NullOr(Schema.String) },
  RequestedBrowserPlayer: { action: SpotifyBrowserControlAction },
  RequestedPlaylistList: {},
  RequestedPlaylistInspect: { playlistId: Schema.NonEmptyString },
  RequestedPlaylistAppend: {
    playlistId: Schema.NonEmptyString,
    uris: Schema.Array(Schema.NonEmptyString).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
    attemptKey: Schema.NonEmptyString,
  },
  ChangedConnection: { status: SpotifyStatus },
  DismissedToast: { id: Schema.Number },
  CompletedOperation: {
    requestId: Schema.Number,
    identity: Schema.String,
    notice: Schema.String,
    revision: Schema.Number,
    status: Schema.NullOr(SpotifyStatus),
    recovery: Schema.optional(Schema.Literal('reload')),
    openUrl: Schema.optional(Schema.String),
    devicesState: Schema.optional(SpotifyDevicesState),
    browser: Schema.optional(SpotifyBrowserPlayback),
    failed: Schema.optional(Schema.Boolean),
    playlists: Schema.optional(Schema.Array(SpotifyPlaylistSummary)),
    playlistSnapshot: Schema.optional(SpotifyPlaylistSnapshot),
    appended: Schema.optional(SpotifyPlaylistAdded),
    writeOutcome: Schema.optional(Schema.Literal('unknown')),
    playlistAttempt: Schema.optional(Schema.String),
  },
})

export type SpotifyProviderMessage = typeof SpotifyProviderMessage.Type

export const SpotifyControlMessage = Schema.Union([
  SpotifyProviderMessage.cases.RequestedPlayback,
  SpotifyProviderMessage.cases.RequestedDisconnect,
  SpotifyProviderMessage.cases.RequestedCompleteCallback,
  SpotifyProviderMessage.cases.RequestedRefreshStatus,
  SpotifyProviderMessage.cases.RequestedLoadDevices,
  SpotifyProviderMessage.cases.RequestedSelectDevice,
  SpotifyProviderMessage.cases.RequestedBrowserPlayer,
  SpotifyProviderMessage.cases.RequestedPlaylistList,
  SpotifyProviderMessage.cases.RequestedPlaylistInspect,
  SpotifyProviderMessage.cases.RequestedPlaylistAppend,
  SpotifyProviderMessage.cases.ChangedConnection,
])
