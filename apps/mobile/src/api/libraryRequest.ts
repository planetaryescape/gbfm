import { Data, Effect, Match } from 'effect'

export class LibrarySessionExpired extends Data.TaggedError('LibrarySessionExpired') {}

export class LibraryItemMissing extends Data.TaggedError('LibraryItemMissing') {}

export class LibraryConflict extends Data.TaggedError('LibraryConflict') {}

export class LibraryRejected extends Data.TaggedError('LibraryRejected') {}

export class LibraryUnavailable extends Data.TaggedError('LibraryUnavailable') {}

export type LibraryError =
  | LibrarySessionExpired
  | LibraryItemMissing
  | LibraryConflict
  | LibraryRejected
  | LibraryUnavailable

const toLibraryError = ({ _tag: tag }: { readonly _tag: string }): LibraryError =>
  Match.value(tag).pipe(
    Match.when('Unauthorized', () => new LibrarySessionExpired()),
    Match.when('NotFound', () => new LibraryItemMissing()),
    Match.whenOr(
      'Conflict',
      'Gone',
      'ReminderCommandConflict',
      'ReminderPreconditionRequired',
      () => new LibraryConflict(),
    ),
    Match.whenOr('BadRequest', 'Forbidden', () => new LibraryRejected()),
    Match.orElse(() => new LibraryUnavailable()),
  )

export const libraryRequest = <A, E extends { readonly _tag: string }, R>(
  request: Effect.Effect<A, E, R>,
): Effect.Effect<A, LibraryError, R> =>
  request.pipe(
    Effect.mapError(toLibraryError),
    Effect.timeoutOrElse({
      duration: '15 seconds',
      orElse: () => Effect.fail(new LibraryUnavailable()),
    }),
  )
