import { Subscription } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Match, Stream } from 'effect'

import type {
  SpotifyBrowserPlayback,
  SpotifyDevicesState,
  SpotifyPlaylistSnapshot,
  SpotifyPlaylistSummary,
} from '../../spotify/connection'
import { PerformSpotify, StartSpotifyClient, WaitBeforeSpotifyToastDismissal } from './commands'
import {
  SpotifyProviderMessage,
  SpotifyProviderModel,
  SpotifyProviderProps,
  type SpotifyToastNotice,
} from './domain'

const TOAST_MILLIS = 6000

const FAILED_TOAST_MILLIS = 10000

const TOAST_ACTIONS = new Set([
  'connect',
  'play',
  'queue',
  'save',
  'select-device',
  'browser-disconnect',
])

interface SpotifyProviderValue {
  readonly identity: string
  readonly interactive: boolean
  readonly revision: number
  readonly busy: boolean
  readonly target: string | null
  readonly notice: string
  readonly recovery?: 'reload'
  readonly toast: typeof SpotifyToastNotice.Type | null
  readonly devicesState: typeof SpotifyDevicesState.Type | null
  readonly browser: typeof SpotifyBrowserPlayback.Type | null
  readonly failed: boolean
  readonly operationAction:
    | NonNullable<(typeof SpotifyProviderModel.Type)['operation']>['action']
    | null
  readonly playlists: ReadonlyArray<SpotifyPlaylistSummary> | null
  readonly playlistSnapshot: SpotifyPlaylistSnapshot | null
  readonly playlistUncertain: ReadonlyArray<string>
  readonly playlistNotice: string
  readonly playlistFailed: boolean
}

const PLAYLIST_ACTIONS: ReadonlySet<string> = new Set([
  'list-playlists',
  'inspect-playlist',
  'append-playlist',
])

const SpotifyProviderDef = Html.component({
  name: 'SpotifyProvider',
  props: SpotifyProviderProps,
  model: SpotifyProviderModel,
  message: SpotifyProviderMessage,
  restore: false,
  shares: {
    value: ({ model, props }): SpotifyProviderValue => ({
      identity: props.identity,
      interactive: model.interactive && model.identity === props.identity,
      revision: model.revision,
      busy: model.operation !== null,
      target: model.operation?.url ?? model.target,
      notice: model.operation ? 'Working…' : model.notice,
      recovery: model.operation === null ? model.recovery : undefined,
      toast: model.toast ?? null,
      devicesState: model.devicesState ?? null,
      browser: model.browser ?? null,
      failed: model.failed,
      operationAction: model.operation?.action ?? null,
      playlists: model.playlists,
      playlistSnapshot: model.playlistSnapshot,
      playlistUncertain: model.playlistUncertain,
      playlistNotice: model.playlistNotice,
      playlistFailed: model.playlistFailed,
    }),
    receives: [
      'RequestedPlayback',
      'RequestedDisconnect',
      'RequestedCompleteCallback',
      'RequestedRefreshStatus',
      'RequestedLoadDevices',
      'RequestedSelectDevice',
      'RequestedBrowserPlayer',
      'RequestedPlaylistList',
      'RequestedPlaylistInspect',
      'RequestedPlaylistAppend',
      'ChangedConnection',
      'DismissedToast',
    ],
  },
})

export const updateSpotifyProvider = SpotifyProviderDef.update({
  StartedClient: ($) => $.evolve({ interactive: true }),
  ChangedIdentity: ($) =>
    $.model.identity === $.props.identity
      ? $.model
      : $.evolve({
          identity: $.props.identity,
          operation: null,
          notice: '',
          recovery: undefined,
          toast: null,
          target: null,
          devicesState: null,
          browser: null,
          failed: false,
          playlists: null,
          playlistSnapshot: null,
          playlistUncertain: [],
          playlistNotice: '',
          playlistFailed: false,
          operationId: $.model.operationId + 1,
          revision: $.model.operationId + 1,
        }),
  RequestedRefreshStatus: ($) =>
    $.model.operation &&
    [
      'connect',
      'disconnect',
      'callback',
      'synchronize',
      'list-playlists',
      'inspect-playlist',
      'append-playlist',
    ].includes($.model.operation.action)
      ? $.model
      : $.evolve({ revision: $.model.operationId + 1, operationId: $.model.operationId + 1 }),
  ChangedConnection: ($, { status }) => {
    const requestId = $.model.operationId + 1
    const revision = requestId

    return $.evolve({
      operation: {
        action: 'synchronize',
        url: '',
        identity: $.props.identity,
        requestId,
        revision,
      },
      operationId: requestId,
      target: null,
      notice: '',
      recovery: undefined,
      toast: null,
    }).run(
      PerformSpotify.make({
        action: 'synchronize',
        url: '',
        identity: $.props.identity,
        requestId,
        revision,
        status,
      }),
    )
  },
  DismissedToast: ($, { id }) => ($.model.toast?.id === id ? $.evolve({ toast: null }) : $.model),
  CompletedOperation: ($, message) => {
    if (
      !$.model.operation ||
      message.identity !== $.props.identity ||
      message.requestId !== $.model.operation.requestId
    )
      return $.model

    const action = $.model.operation.action

    const toast =
      TOAST_ACTIONS.has(action) && message.notice !== ''
        ? {
            id: message.requestId,
            text: message.notice,
            failed: message.failed ?? false,
            recovery: message.recovery,
            ...(message.openUrl === undefined ? null : { openUrl: message.openUrl }),
          }
        : null

    let playlistSnapshot = $.model.playlistSnapshot

    if (action === 'append-playlist' && message.appended) {
      if (message.appended.snapshot) playlistSnapshot = message.appended.snapshot
      else if (playlistSnapshot?.playlistId === message.appended.playlistId)
        playlistSnapshot = {
          ...playlistSnapshot,
          uris: [...new Set([...playlistSnapshot.uris, ...message.appended.uris])],
        }
    } else if (message.playlistSnapshot !== undefined) playlistSnapshot = message.playlistSnapshot

    const playlistUncertain =
      action === 'append-playlist' && message.writeOutcome === 'unknown' && message.playlistAttempt
        ? [...new Set([...$.model.playlistUncertain, message.playlistAttempt])]
        : $.model.playlistUncertain

    const next = $.evolve({
      operation: null,
      notice: message.notice,
      failed: message.failed ?? false,
      recovery: message.recovery,
      toast,
      target: $.model.operation.url,
      revision: message.status === null ? $.model.revision : message.revision,
      playlistSnapshot,
      playlistUncertain,
      ...(PLAYLIST_ACTIONS.has(action)
        ? {
            playlistNotice: message.notice,
            playlistFailed: message.failed ?? false,
          }
        : null),
      ...(action === 'list-playlists' && message.playlists !== undefined
        ? { playlists: message.playlists }
        : null),
      ...(action === 'disconnect'
        ? {
            devicesState: null,
            browser: null,
            playlists: null,
            playlistSnapshot: null,
            playlistNotice: '',
            playlistFailed: false,
          }
        : {
            ...(message.devicesState === undefined ? null : { devicesState: message.devicesState }),
            ...(message.browser === undefined ? null : { browser: message.browser }),
          }),
    })

    return toast === null || toast.recovery
      ? next
      : next.run(
          WaitBeforeSpotifyToastDismissal.make({
            id: toast.id,
            millis: toast.failed || toast.openUrl ? FAILED_TOAST_MILLIS : TOAST_MILLIS,
          }),
        )
  },
  RequestedPlayback: ($, { action, url }) => {
    if (!$.model.interactive || $.model.operation || $.model.identity !== $.props.identity)
      return $.model

    const operation = {
      action,
      url,
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: action === 'connect' ? $.model.operationId + 1 : $.model.revision,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make(operation))
  },
  RequestedLoadDevices: ($) => {
    if (!$.model.interactive || $.model.operation || $.model.identity !== $.props.identity)
      return $.model

    const operation = {
      action: 'load-devices' as const,
      url: '',
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.revision,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      recovery: undefined,
    }).run(PerformSpotify.make(operation))
  },
  RequestedSelectDevice: ($, { deviceId }) => {
    if (!$.model.interactive || $.model.operation || $.model.identity !== $.props.identity)
      return $.model

    const operation = {
      action: 'select-device' as const,
      url: '',
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.revision,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make({ ...operation, deviceId }))
  },
  RequestedBrowserPlayer: ($, { action }) => {
    if (!$.model.interactive || $.model.operation || $.model.identity !== $.props.identity)
      return $.model

    const operationAction = Match.value(action).pipe(
      Match.when('toggle', () => 'browser-toggle' as const),
      Match.when('next', () => 'browser-next' as const),
      Match.when('disconnect', () => 'browser-disconnect' as const),
      Match.exhaustive,
    )

    const operation = {
      action: operationAction,
      url: '',
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.revision,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      recovery: undefined,
    }).run(PerformSpotify.make(operation))
  },
  RequestedPlaylistList: ($) => {
    if (!$.model.interactive || $.model.operation || $.model.identity !== $.props.identity)
      return $.model

    const operation: NonNullable<(typeof SpotifyProviderModel.Type)['operation']> = {
      action: 'list-playlists',
      url: '',
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.revision,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      playlistNotice: '',
      playlistFailed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make(operation))
  },
  RequestedPlaylistInspect: ($, { playlistId }) => {
    if (!$.model.interactive || $.model.operation || $.model.identity !== $.props.identity)
      return $.model

    const operation: NonNullable<(typeof SpotifyProviderModel.Type)['operation']> = {
      action: 'inspect-playlist',
      url: playlistId,
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.revision,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      playlistSnapshot: null,
      playlistNotice: '',
      playlistFailed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make(operation))
  },
  RequestedPlaylistAppend: ($, { playlistId, uris, attemptKey }) => {
    if (
      !$.model.interactive ||
      $.model.operation ||
      $.model.identity !== $.props.identity ||
      uris.length === 0 ||
      $.model.playlistUncertain.includes(attemptKey)
    )
      return $.model

    const operation: NonNullable<(typeof SpotifyProviderModel.Type)['operation']> = {
      action: 'append-playlist',
      url: playlistId,
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.revision,
      uris,
      attemptKey,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      playlistNotice: '',
      playlistFailed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make(operation))
  },
  RequestedDisconnect: ($) => {
    if (
      !$.model.interactive ||
      $.model.identity !== $.props.identity ||
      $.model.operation?.action === 'append-playlist'
    )
      return $.model

    const operation: NonNullable<(typeof SpotifyProviderModel.Type)['operation']> = {
      action: 'disconnect',
      url: '',
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.operationId + 1,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make(operation))
  },
  RequestedCompleteCallback: ($) => {
    if ($.model.operation || $.model.identity !== $.props.identity) return $.model

    const operation: NonNullable<(typeof SpotifyProviderModel.Type)['operation']> = {
      action: 'callback',
      url: '',
      identity: $.props.identity,
      requestId: $.model.operationId + 1,
      revision: $.model.operationId + 1,
    }

    return $.evolve({
      operation,
      operationId: operation.requestId,
      notice: '',
      failed: false,
      recovery: undefined,
      toast: null,
    }).run(PerformSpotify.make(operation))
  },
})

export const SpotifyProvider = SpotifyProviderDef.make({
  init: ($) =>
    $.set({
      interactive: false,
      identity: $.props.identity,
      revision: 0,
      operationId: 0,
      operation: null,
      target: null,
      notice: '',
      toast: null,
      devicesState: null,
      browser: null,
      failed: false,
      playlists: null,
      playlistSnapshot: null,
      playlistUncertain: [],
      playlistNotice: '',
      playlistFailed: false,
    }).run(StartSpotifyClient.make({ identity: $.props.identity, revision: 0 })),
  subscriptions: ({ props }) => [
    Subscription.make('SpotifyIdentity', props.identity, () =>
      Stream.succeed(SpotifyProviderMessage.ChangedIdentity()),
    ),
  ],
  update: updateSpotifyProvider,
})

export { SpotifyProviderMessage, SpotifyProviderMessage as SpotifyMessage } from './domain'

export { spotifyCommandsLayer } from './commands'
