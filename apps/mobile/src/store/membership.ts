import { Effect, Exit, Option, Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import type * as AtomRegistry from 'effect/reactivity/AtomRegistry'

import { authState } from './auth'
import type { Session } from './useSession'

/** In-memory invalidation and write gates are shared only by the exact account and token. */
const membershipVersion = Atom.family((_session: Session) => Atom.make(0))

const membershipPending = Atom.family((_session: Session) =>
  Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(Atom.keepAlive),
)

const membershipActive = Atom.family((session: Session) =>
  Atom.make((get) => {
    const current = get(authState)

    return (
      current.user?.id === session.identity &&
      current.sessionToken === Redacted.value(session.token)
    )
  }),
)

export const membershipScope = (session: Session) => ({
  version: membershipVersion(session),
  pending: membershipPending(session),
  active: membershipActive(session),
})

/** Serializes a target's writes, refreshes all membership readers and ignores a replaced session. */
export const writeMembership = Effect.fn('Membership.write')(function* <A, E>(
  registry: AtomRegistry.AtomRegistry,
  session: Session,
  target: string,
  request: Effect.Effect<A, E>,
) {
  const scope = membershipScope(session)
  const owner = registry.get(authState)

  if (!registry.get(scope.active) || registry.get(scope.pending).has(target))
    return Option.none<A>()
  registry.update(scope.pending, (pending) => new Set([...pending, target]))

  return yield* Effect.gen(function* () {
    const result = yield* Effect.exit(request)

    if (!registry.get(scope.active) || registry.get(authState) !== owner) return Option.none<A>()
    registry.update(scope.version, (version) => version + 1)

    return Exit.isSuccess(result)
      ? Option.some(result.value)
      : yield* Effect.failCause(result.cause)
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        registry.update(
          scope.pending,
          (pending) => new Set([...pending].filter((key) => key !== target)),
        )
      }),
    ),
  )
})
