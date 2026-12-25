import { Effect, Schema } from 'effect'

export const QueueTracklistEntry = Schema.Struct({
  title: Schema.String,
  artist: Schema.optionalKey(Schema.String),
  timestamp: Schema.optionalKey(Schema.Number),
  links: Schema.optionalKey(Schema.Array(Schema.String)),
})

export type QueueTracklistEntryType = (typeof QueueTracklistEntry)['Type']

export const QueueTrack = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  slug: Schema.String,
  url: Schema.String,
  thumbnailUrl: Schema.NullOr(Schema.String),
  type: Schema.Literals(['mix', 'track', 'misc']),
  creators: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        username: Schema.NullOr(Schema.String),
      }),
    ),
  ),
  tracklist: Schema.optional(Schema.Array(QueueTracklistEntry)),
})

export const PersistedQueue = Schema.Struct({
  tracks: Schema.Array(QueueTrack),
  currentIndex: Schema.Number,
})

export type QueueTrackType = (typeof QueueTrack)['Type']

export const hasCompleteCreators = (track: QueueTrackType) =>
  track.creators !== undefined &&
  track.creators.length > 0 &&
  track.creators.every((creator) => creator.id.trim() !== '' && creator.name.trim() !== '')

export type PersistedQueueType = (typeof PersistedQueue)['Type']

export class AudioStorageError extends Error {
  readonly _tag = 'AudioStorageError'

  constructor(
    readonly operation: 'read' | 'write' | 'delete' | 'parse',
    cause?: unknown,
  ) {
    super(`Unable to ${operation} audio playback state`, { cause })
  }
}

/** Decode and validate persisted queue state. Rejects fractional/out-of-range
 *  indexes, invalid empty-queue indexes, and duplicate track IDs. */
export const parsePersistedQueue = (
  value: Schema.Json,
): Effect.Effect<PersistedQueueType, AudioStorageError> =>
  Schema.decodeUnknownEffect(PersistedQueue)(value).pipe(
    Effect.mapError((cause) => new AudioStorageError('parse', cause)),
    Effect.filterOrFail(
      (queue) => {
        const indexIsValid =
          Number.isInteger(queue.currentIndex) &&
          (queue.tracks.length === 0
            ? queue.currentIndex === -1
            : queue.currentIndex >= -1 && queue.currentIndex < queue.tracks.length)

        return (
          indexIsValid &&
          new Set(queue.tracks.map((track) => track.id)).size === queue.tracks.length
        )
      },
      () => new AudioStorageError('parse'),
    ),
  )
