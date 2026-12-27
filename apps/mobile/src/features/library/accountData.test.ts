import { Deferred, Effect, Exit, Fiber, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'
import { expect, test } from 'vitest'

import { LibraryUnavailable } from '@/api/libraryRequest'

import { commitChange, createAccountAtoms, reloadAccountData } from './accountData'

test('shows an optimistic change and rolls it back on failure without losing other entries', async () => {
  const registry = AtomRegistry.make()
  const data = createAccountAtoms(Effect.succeed(['first', 'second']))
  const unmount = registry.mount(data.view)

  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* AtomRegistry.getResult(registry, data.source)
        const started = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<void, LibraryUnavailable>()

        const sending = yield* commitChange(registry, data, {
          key: 'first',
          apply: (items) => items.filter((item) => item !== 'first'),
          owns: () => true,
          request: Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(answer)),
          ),
        }).pipe(Effect.exit, Effect.forkChild)

        yield* Deferred.await(started)
        expect(AsyncResult.value(registry.get(data.view))).toEqual(Option.some(['second']))
        yield* Deferred.fail(answer, new LibraryUnavailable())
        expect(Exit.isFailure(yield* Fiber.join(sending))).toBe(true)
        expect(AsyncResult.value(registry.get(data.view))).toEqual(Option.some(['first', 'second']))
        expect(registry.get(data.busyKeys).size).toBe(0)
      }),
    )
  } finally {
    unmount()
    registry.dispose()
  }
})

test('discards private values and a late save when the account loses ownership', async () => {
  const registry = AtomRegistry.make()
  const active = Atom.make(true)
  let server = ['private note']

  const data = createAccountAtoms(
    Effect.sync(() => server),
    active,
  )

  const unmount = registry.mount(data.view)

  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* AtomRegistry.getResult(registry, data.source)
        const started = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<void>()
        let delivered = false

        const sending = yield* commitChange(registry, data, {
          key: 'note',
          apply: () => ['edited note'],
          owns: () => registry.get(active),
          request: Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Deferred.await(answer)),
          ),
          onSaved: () => {
            delivered = true
          },
        }).pipe(Effect.forkChild)

        yield* Deferred.await(started)
        registry.set(active, false)
        expect(AsyncResult.value(registry.get(data.view))).toEqual(Option.none())
        expect(AsyncResult.value(registry.get(data.source))).toEqual(Option.none())
        yield* Deferred.succeed(answer, undefined)
        yield* Fiber.join(sending)
        expect(delivered).toBe(false)
        expect(registry.get(data.changes)).toEqual([])
        server = ['fresh account data']
        registry.set(active, true)
        yield* AtomRegistry.getResult(registry, data.source)
        expect(AsyncResult.value(registry.get(data.view))).toEqual(
          Option.some(['fresh account data']),
        )
      }),
    )
  } finally {
    unmount()
    registry.dispose()
  }
})

test('reconciles a successful update with the authoritative server answer', async () => {
  const registry = AtomRegistry.make()
  let server = ['old']
  const data = createAccountAtoms(Effect.sync(() => server))
  const unmount = registry.mount(data.view)

  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* AtomRegistry.getResult(registry, data.source)
        yield* commitChange(registry, data, {
          key: 'entry',
          apply: () => ['edited'],
          owns: () => true,
          request: Effect.sync(() => {
            server = ['server-normalized']
          }),
        })
        expect(AsyncResult.value(registry.get(data.view))).toEqual(
          Option.some(['server-normalized']),
        )
        expect(registry.get(data.busyKeys).size).toBe(0)
      }),
    )
  } finally {
    unmount()
    registry.dispose()
  }
})

test('keeps the last loaded list when a refresh fails, then clears it on sign-out', async () => {
  const registry = AtomRegistry.make()
  const active = Atom.make(true)
  let unavailable = false

  const data = createAccountAtoms(
    Effect.suspend(() =>
      unavailable ? Effect.fail(new LibraryUnavailable()) : Effect.succeed(['saved']),
    ),
    active,
  )

  const unmount = registry.mount(data.view)

  try {
    await Effect.runPromise(AtomRegistry.getResult(registry, data.source))
    unavailable = true
    await Effect.runPromise(reloadAccountData(registry, data))
    expect(AsyncResult.isFailure(registry.get(data.view))).toBe(true)
    expect(AsyncResult.value(registry.get(data.view))).toEqual(Option.some(['saved']))
    registry.set(active, false)
    expect(AsyncResult.value(registry.get(data.view))).toEqual(Option.none())
  } finally {
    unmount()
    registry.dispose()
  }
})

test('finishes an in-flight refresh on sign-out and never exposes its late response', async () => {
  const registry = AtomRegistry.make()
  const active = Atom.make(true)

  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>()
        const answer = yield* Deferred.make<ReadonlyArray<string>>()
        let loaded = false

        const data = createAccountAtoms(
          Effect.suspend(() => {
            if (loaded)
              return Deferred.succeed(started, undefined).pipe(
                Effect.andThen(Deferred.await(answer)),
              )
            loaded = true

            return Effect.succeed(['private'])
          }),
          active,
        )

        const unmount = registry.mount(data.view)

        try {
          yield* AtomRegistry.getResult(registry, data.source)
          const refreshing = yield* reloadAccountData(registry, data).pipe(Effect.forkChild)
          yield* Deferred.await(started)
          registry.set(active, false)
          yield* Fiber.join(refreshing)
          yield* Deferred.succeed(answer, ['late private data'])
          expect(AsyncResult.value(registry.get(data.view))).toEqual(Option.none())
        } finally {
          unmount()
        }
      }),
    )
  } finally {
    registry.dispose()
  }
})
