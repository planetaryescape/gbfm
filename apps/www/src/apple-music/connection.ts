import { UiSchema } from '@effect/ui'
import { Context, Data, type Effect, Schema, type Stream } from 'effect'

export const AppleSnapshot = Schema.Struct({
  ready: Schema.Boolean,
  connected: Schema.Boolean,
  playing: Schema.Boolean,
  currentId: Schema.NullOr(Schema.String),
  trackName: Schema.String,
  canSkip: Schema.Boolean,
  saved: Schema.Array(Schema.String),
  error: Schema.String,
})

export type AppleSnapshot = typeof AppleSnapshot.Type

export const emptyAppleSnapshot: AppleSnapshot = {
  ready: false,
  connected: false,
  playing: false,
  currentId: null,
  trackName: '',
  canSkip: false,
  saved: [],
  error: '',
}

export const AppleOperation = UiSchema.TaggedEnum({
  Prepare: {},
  Connect: {},
  Disconnect: {},
  Play: { url: Schema.NonEmptyString },
  Resume: {},
  Pause: {},
  Next: {},
  Queue: { url: Schema.NonEmptyString },
  Save: { url: Schema.NonEmptyString },
  CreatePlaylist: {
    name: Schema.NonEmptyString,
    urls: Schema.Array(Schema.NonEmptyString).check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  },
})

export type AppleOperation = typeof AppleOperation.Type

export class AppleMusicError extends Data.TaggedError('AppleMusicError')<{
  readonly message: string
}> {}

export class AppleConnection extends Context.Service<
  AppleConnection,
  {
    readonly snapshots: Stream.Stream<AppleSnapshot>
    readonly prepare: Effect.Effect<void, AppleMusicError>
    readonly perform: (operation: AppleOperation) => Effect.Effect<string, AppleMusicError>
  }
>()('appleMusic/Connection') {}
