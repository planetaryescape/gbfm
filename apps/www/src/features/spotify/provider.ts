import { Subscription } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Match, Stream } from 'effect'

import type { SpotifyBrowserPlayback, SpotifyDevicesState } from '../../spotify/connection'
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
}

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
    }),
    receives: [
      'RequestedPlayback',
      'RequestedDisconnect',
      'RequestedCompleteCallback',
      'RequestedRefreshStatus',
      'RequestedLoadDevices',
      'RequestedSelectDevice',
      'RequestedBrowserPlayer',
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
          operationId: $.model.operationId + 1,
          revision: $.model.operationId + 1,
        }),
  RequestedRefreshStatus: ($) =>
    $.model.operation &&
    ['connect', 'disconnect', 'callback', 'synchronize'].includes($.model.operation.action)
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

    const next = $.evolve({
      operation: null,
      notice: message.notice,
      recovery: message.recovery,
      toast,
      target: $.model.operation.url,
      revision: message.status === null ? $.model.revision : message.revision,
      ...(action === 'disconnect'
        ? { devicesState: null, browser: null }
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
      recovery: undefined,
    }).run(PerformSpotify.make(operation))
  },
  RequestedDisconnect: ($) => {
    if (!$.model.interactive || $.model.identity !== $.props.identity) return $.model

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
