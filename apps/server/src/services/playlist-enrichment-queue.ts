import { Context, Effect, Layer, Schema } from 'effect'

import { PlaylistEnrichmentQueueUnavailable } from '@/errors'

export const PlaylistEnrichmentOperationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const dispatchAttempts = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
)

export const PlaylistEnrichmentJob = Schema.TaggedStruct('PlaylistEnrichmentJob', {
  playlistId: Schema.optionalKey(Schema.String),
  reason: Schema.Literals(['after_import', 'manual']),
  operationId: Schema.optionalKey(PlaylistEnrichmentOperationId),
  dispatchAttempts: Schema.optionalKey(dispatchAttempts),
})

export type PlaylistEnrichmentJob = typeof PlaylistEnrichmentJob.Type

export interface PlaylistEnrichmentQueue {
  readonly enqueue: (
    job: PlaylistEnrichmentJob,
  ) => Effect.Effect<void, PlaylistEnrichmentQueueUnavailable>
}

export const PlaylistEnrichmentQueue =
  Context.Service<PlaylistEnrichmentQueue>('PlaylistEnrichmentQueue')

export interface PlaylistEnrichmentQueueSender {
  send(message: PlaylistEnrichmentJob): Promise<object | void>
}

export const PlaylistEnrichmentQueueLayer = (queue: PlaylistEnrichmentQueueSender) =>
  Layer.succeed(PlaylistEnrichmentQueue, {
    enqueue: Effect.fn('PlaylistEnrichmentQueue.enqueue')((job) =>
      Effect.tryPromise({
        try: () => queue.send(job),
        catch: () =>
          new PlaylistEnrichmentQueueUnavailable({
            playlistId: job.playlistId ?? job.operationId ?? 'playlist',
          }),
      }).pipe(Effect.asVoid),
    ),
  })

export const PlaylistEnrichmentQueueTestLayer = Layer.succeed(PlaylistEnrichmentQueue, {
  enqueue: () => Effect.void,
})
