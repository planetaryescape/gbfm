import { Command, Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Effect, Layer, Schema, Stream } from 'effect'

import {
  AppleOperation,
  AppleConnection,
  AppleSnapshot,
  emptyAppleSnapshot,
} from '../../apple-music/connection'
import { AppleConnectionLive } from '../../apple-music/runtime'

export const AppleMessage = UiSchema.TaggedEnum({
  Requested: {
    operation: AppleOperation,
  },
  ChangedSnapshot: { snapshot: AppleSnapshot, identity: Schema.String },
  ChangedIdentity: {},
  Completed: {
    identity: Schema.String,
    requestId: Schema.Number,
    notice: Schema.String,
    failed: Schema.Boolean,
    attemptedExport: Schema.NullOr(Schema.String),
  },
  DismissedNotice: {},
})

export const AppleControlMessage = Schema.Union([
  AppleMessage.cases.Requested,
  AppleMessage.cases.DismissedNotice,
])

export class PerformApple extends Command.Service<PerformApple>()('appleMusic/Perform', {
  args: {
    operation: AppleOperation,
    identity: Schema.String,
    requestId: Schema.Number,
  },
  success: AppleMessage.cases.Completed,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      AppleConnection,
      (connection) => (args) =>
        connection.perform(args.operation).pipe(
          Effect.match({
            onSuccess: (notice) =>
              AppleMessage.Completed({
                identity: args.identity,
                requestId: args.requestId,
                notice,
                failed: false,
                attemptedExport: AppleOperation.guards.CreatePlaylist(args.operation)
                  ? args.operation.exportId
                  : null,
              }),
            onFailure: (error) =>
              AppleMessage.Completed({
                identity: args.identity,
                requestId: args.requestId,
                notice: error.message,
                failed: true,
                attemptedExport:
                  AppleOperation.guards.CreatePlaylist(args.operation) &&
                  error.writeOutcome === 'unknown'
                    ? args.operation.exportId
                    : null,
              }),
          }),
        ),
    ),
  )
}

const Provider = Html.component({
  name: 'AppleProvider',
  props: Schema.Struct({ identity: Schema.String, enabled: Schema.Boolean }),
  model: Schema.Struct({
    identity: Schema.String,
    enabled: Schema.Boolean,
    snapshot: AppleSnapshot,
    busy: Schema.Boolean,
    requestId: Schema.Number,
    notice: Schema.String,
    failed: Schema.Boolean,
    playlistAttempts: Schema.Array(Schema.String),
    resetting: Schema.Boolean,
  }),
  message: AppleMessage,
  restore: false,
  shares: {
    value: ({ model, props }) => ({
      ...model,
      enabled: props.enabled,
      interactive: props.enabled && model.identity === props.identity,
    }),
    receives: ['Requested', 'DismissedNotice'],
  },
})

export const AppleProviderNoDeps = Provider.make({
  init: ({ props }) => ({
    identity: props.identity,
    enabled: props.enabled,
    snapshot: emptyAppleSnapshot,
    busy: false,
    requestId: 0,
    notice: '',
    failed: false,
    playlistAttempts: [],
    resetting: false,
  }),
  subscriptions: ({ props }) => [
    Subscription.make('applePrepare', props.enabled, () =>
      props.enabled && typeof window !== 'undefined' && typeof document !== 'undefined'
        ? Stream.fromEffect(
            Effect.flatMap(AppleConnection, (connection) =>
              connection.prepare.pipe(
                Effect.match({
                  onSuccess: () =>
                    AppleMessage.Completed({
                      identity: props.identity,
                      requestId: 0,
                      notice: '',
                      failed: false,
                      attemptedExport: null,
                    }),
                  onFailure: (error) =>
                    AppleMessage.Completed({
                      identity: props.identity,
                      requestId: 0,
                      notice: error.message,
                      failed: true,
                      attemptedExport: null,
                    }),
                }),
              ),
            ),
          )
        : Stream.empty,
    ),
    Subscription.make('appleIdentity', [props.identity, props.enabled], () =>
      Stream.succeed(AppleMessage.ChangedIdentity()),
    ),
    Subscription.make('appleSnapshots', [props.enabled, props.identity], () =>
      props.enabled
        ? Stream.unwrap(
            Effect.map(AppleConnection, (connection) =>
              connection.snapshots.pipe(
                Stream.map((snapshot) =>
                  AppleMessage.ChangedSnapshot({ snapshot, identity: props.identity }),
                ),
              ),
            ),
          )
        : Stream.empty,
    ),
  ],
  update: {
    ChangedIdentity: ($) => {
      if ($.props.identity === $.model.identity && $.props.enabled === $.model.enabled)
        return $.model
      const requestId = $.model.requestId + 1

      return $.evolve({
        identity: $.props.identity,
        enabled: $.props.enabled,
        snapshot: emptyAppleSnapshot,
        busy: true,
        resetting: true,
        requestId,
        notice: '',
        playlistAttempts: [],
      }).run(
        PerformApple.make({
          operation: AppleOperation.Disconnect(),
          requestId,
          identity: $.props.identity,
        }),
      )
    },
    ChangedSnapshot: ($, { snapshot, identity }) => {
      if (
        identity !== $.props.identity ||
        identity !== $.model.identity ||
        ($.model.resetting && snapshot.connected)
      )
        return $.model

      if (snapshot.error && snapshot.errorSequence !== $.model.snapshot.errorSequence)
        return $.evolve({ snapshot, notice: snapshot.error, failed: true })

      return $.evolve({ snapshot })
    },
    Requested: ($, args) => {
      if (!$.props.enabled || $.model.busy || $.model.identity !== $.props.identity) return $.model

      if (
        AppleOperation.guards.CreatePlaylist(args.operation) &&
        $.model.playlistAttempts.includes(args.operation.exportId)
      )
        return $.model

      const requestId = $.model.requestId + 1

      return $.evolve({
        busy: true,
        requestId,
        notice: '',
        failed: false,
      }).run(PerformApple.make({ ...args, requestId, identity: $.props.identity }))
    },
    Completed: ($, result) =>
      result.identity === $.props.identity && result.requestId === $.model.requestId
        ? $.evolve({
            busy: false,
            resetting: false,
            notice: result.notice,
            failed: result.failed,
            playlistAttempts: result.attemptedExport
              ? [...new Set([...$.model.playlistAttempts, result.attemptedExport])]
              : $.model.playlistAttempts,
          })
        : $.model,
    DismissedNotice: ($) => $.evolve({ notice: '', failed: false }),
  },
})

export const AppleProvider = AppleProviderNoDeps

export const appleCommandsLayer: Layer.Layer<PerformApple | AppleConnection> =
  PerformApple.layer.pipe(Layer.provideMerge(AppleConnectionLive))
