import { Mount, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Effect, Queue, Schema, Stream } from 'effect'

import { PlayerMessage, PlayerProvider } from '../player/provider'
import { loadCanvas } from './registry'

export { hasCanvas } from './registry'

const RunCanvas = Mount.makeStream(
  'RunCanvas',
  { args: { name: Schema.String, mediaBase: Schema.String, paused: Schema.Boolean } },
  (host: HTMLElement, args, changes) =>
    Stream.callback<'started'>(
      Effect.fnUntraced(function* (queue) {
        const [canvas, { runCanvas }] = yield* Effect.promise(() =>
          Promise.all([loadCanvas(args.name), import('./run')]),
        )

        if (!canvas) return

        const running = yield* Effect.acquireRelease(
          Effect.sync(() =>
            runCanvas(host, {
              canvas,
              mediaUrl: (path) => `${args.mediaBase}/${path}`,
              onStarted: () => Queue.offerUnsafe(queue, 'started'),
            }),
          ),
          (running) => Effect.sync(running.dispose),
        )

        yield* Stream.runForEach(changes, ({ paused }) =>
          Effect.sync(() => {
            if (paused) running.pause()
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

export const ListeningCanvasMessage = UiSchema.TaggedEnum({ StartedPlayback: {} })

export const ListeningCanvas = Html.component({
  name: 'ListeningCanvas',
  props: Schema.Struct({ name: Schema.String, mediaBase: Schema.String }),
  model: Schema.Null,
  message: ListeningCanvasMessage,
  reads: { provider: { owner: PlayerProvider, optional: true } },
}).make({
  init: () => null,
  update: ($) =>
    $.reads.provider?.snapshot.transport.isPlaying
      ? $.send(PlayerProvider, PlayerMessage.RequestedTogglePlayPause())
      : $.model,
  view: (h) =>
    h.div.class('listening-canvas').onMount(
      RunCanvas({
        name: h.props.name,
        mediaBase: h.props.mediaBase,
        paused: h.reads.provider?.snapshot.transport.isPlaying ?? false,
      }).pipe(Mount.map(() => ListeningCanvasMessage.StartedPlayback())),
    ),
})
