import { Deferred, Effect, Exit, Fiber, Match, Option, Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'
import { expect, test } from 'vitest'

import { LibraryConflict } from '@/api/libraryRequest'
import { createAccountAtoms } from '@/features/library/accountData'

import { authState, type AuthSession } from './auth'
import { membershipScope, writeMembership } from './membership'
import type { Session } from './useSession'

const account = (identity: string, token = identity): AuthSession => ({
  sessionToken: token,
  user: {
    id: identity,
    name: 'Fixture',
    username: null,
    email: 'fixture@example.test',
    avatarUrl: null,
    verified: true,
    createdAt: '',
    updatedAt: '',
  },
})

const session: Session = { identity: 'first', token: Redacted.make('first') }

test('a gated write refreshes mounted membership and library readers, including revision failures', async () => {
  const registry = AtomRegistry.make({
    initialValues: [[authState, account('first'), { skipInitialRun: true }]],
  })

  const scope = membershipScope(session)
  let server = false

  const membership = Atom.make((get) => {
    get(scope.version)

    return Effect.sync(() => server)
  })

  const library = createAccountAtoms(
    Effect.sync(() => (server ? ['saved'] : [])),
    scope.active,
    scope.version,
  )

  const unmountMembership = registry.mount(membership)
  const unmountLibrary = registry.mount(library.view)

  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        expect(yield* AtomRegistry.getResult(registry, membership)).toBe(false)
        expect(yield* AtomRegistry.getResult(registry, library.source)).toEqual([])
        const started = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<void>()

        const writing = yield* writeMembership(
          registry,
          session,
          'audio:one',
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(answer)),
            Effect.andThen(
              Effect.sync(() => {
                server = true

                return true
              }),
            ),
          ),
        ).pipe(Effect.forkChild)

        yield* Deferred.await(started)
        expect(
          yield* writeMembership(registry, session, 'audio:one', Effect.die('Duplicate write')),
        ).toEqual(Option.none())
        yield* Deferred.succeed(answer, undefined)
        expect(yield* Fiber.join(writing)).toEqual(Option.some(true))
        expect(
          yield* AtomRegistry.getResult(registry, membership, { suspendOnWaiting: true }),
        ).toBe(true)
        expect(
          yield* AtomRegistry.getResult(registry, library.source, { suspendOnWaiting: true }),
        ).toEqual(['saved'])

        server = false
        expect(
          Exit.isFailure(
            yield* writeMembership(
              registry,
              session,
              'audio:one',
              Effect.fail(new LibraryConflict()),
            ).pipe(Effect.exit),
          ),
        ).toBe(true)
        expect(
          yield* AtomRegistry.getResult(registry, membership, { suspendOnWaiting: true }),
        ).toBe(false)
        expect(
          yield* AtomRegistry.getResult(registry, library.source, { suspendOnWaiting: true }),
        ).toEqual([])
        expect(registry.get(scope.pending).size).toBe(0)
      }),
    )
  } finally {
    unmountMembership()
    unmountLibrary()
    registry.dispose()
  }
})

test.each(['account', 'rotation', 'signout'])(
  'a late write cannot invalidate or deliver into a replaced %s session',
  async (replacement) => {
    const registry = AtomRegistry.make({
      initialValues: [[authState, account('first'), { skipInitialRun: true }]],
    })

    const scope = membershipScope(session)
    const unmount = registry.mount(scope.version)

    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const started = yield* Deferred.make<void>()
          const answer = yield* Deferred.make<boolean>()

          const writing = yield* writeMembership(
            registry,
            session,
            'show:one',
            Deferred.succeed(started, undefined).pipe(Effect.andThen(Deferred.await(answer))),
          ).pipe(Effect.forkChild)

          yield* Deferred.await(started)
          registry.ensureNode(authState).setInitialValue(
            Match.value(replacement).pipe(
              Match.when('account', () => account('second')),
              Match.when('rotation', () => account('first', 'rotated')),
              Match.orElse(() => ({ user: null, sessionToken: null })),
            ),
          )
          expect(registry.get(scope.active)).toBe(false)
          yield* Deferred.succeed(answer, true)
          expect(yield* Fiber.join(writing)).toEqual(Option.none())
          expect(registry.get(scope.version)).toBe(0)
          expect(registry.get(scope.pending).size).toBe(0)
        }),
      )
    } finally {
      unmount()
      registry.dispose()
    }
  },
)
