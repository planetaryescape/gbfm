import { Cause, Effect, Exit, Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import * as AtomRegistry from 'effect/reactivity/AtomRegistry'

import { LibrarySessionExpired, type LibraryError } from '@/api/libraryRequest'

type ChangeState = 'saving' | 'refreshing' | 'saved'

type Change<Value> = {
  readonly key: string
  readonly state: ChangeState
  readonly apply: (value: Value) => Value
}

/**
 * One account's data, held in memory only. Changes sit on top of the last server answer until a
 * reload includes them, so `apply` must give the same result when it runs twice.
 */
export const createAccountAtoms = <Value>(
  load: Effect.Effect<Value, LibraryError>,
  active: Atom.Atom<boolean> = Atom.make(true),
  version?: Atom.Atom<number>,
) => {
  const loader = Atom.make((get) => {
    if (version) get(version)

    return get(active) ? Atom.make(load) : null
  })

  const source = Atom.make((get): AsyncResult.AsyncResult<Value, LibraryError> => {
    const current = get(loader)

    if (!current) return AsyncResult.fail(new LibrarySessionExpired())
    const result = get(current)
    const previous = get.self<AsyncResult.AsyncResult<Value, LibraryError>>()

    return AsyncResult.isInitial(result)
      ? AsyncResult.waitingFrom(previous)
      : AsyncResult.replacePrevious(result, previous)
  })

  const changes = Atom.make<ReadonlyArray<Change<Value>>>([])

  const view = Atom.make((get) => {
    const result = get(source)

    if (!get(active)) return AsyncResult.initial<Value, LibraryError>()
    const applied = get(changes)

    return AsyncResult.map(result, (value) =>
      applied.reduce((current, change) => change.apply(current), value),
    )
  })

  const busyKeys = Atom.make(
    (get): ReadonlySet<string> =>
      new Set(get(changes).flatMap(({ key, state }) => (state === 'saved' ? [] : [key]))),
  )

  return { source, changes, view, busyKeys, active, loader }
}

export type AccountData<Value> = ReturnType<typeof createAccountAtoms<Value>>

export const reloadAccountData = Effect.fn('AccountData.reload')(function* <Value>(
  registry: AtomRegistry.AtomRegistry,
  data: AccountData<Value>,
) {
  const settled = new Set(registry.get(data.changes).filter(({ state }) => state !== 'saving'))

  if (!registry.get(data.active)) return
  registry.refresh(data.loader)

  const loaded = yield* Effect.exit(
    AtomRegistry.getResult(registry, data.source, { suspendOnWaiting: true }),
  )

  if (!registry.get(data.active)) {
    registry.set(data.changes, [])

    return
  }

  registry.update(data.changes, (changes) =>
    changes.flatMap((change): ReadonlyArray<Change<Value>> => {
      if (!settled.has(change)) return [change]

      return Exit.isSuccess(loaded) ? [] : [{ ...change, state: 'saved' }]
    }),
  )
})

/** Shows a change at once, sends it, and takes it back if it fails. Fails only for the owner. */
export const commitChange = Effect.fn('AccountData.commit')(function* <Value, Answer>(
  registry: AtomRegistry.AtomRegistry,
  data: AccountData<Value>,
  input: {
    readonly key: string
    readonly apply: (value: Value) => Value
    readonly request: Effect.Effect<Answer, LibraryError>
    readonly owns: () => boolean
    readonly onSaved?: (() => void) | undefined
  },
) {
  const { key, apply, request, owns, onSaved } = input

  if (!owns() || registry.get(data.busyKeys).has(key)) return

  const change: Change<Value> = { key, apply, state: 'saving' }
  registry.update(data.changes, (changes) => [...changes, change])
  const sent = yield* Effect.exit(request)

  if (!owns()) {
    registry.set(data.changes, [])

    return
  }

  if (Exit.isFailure(sent)) {
    registry.update(data.changes, (changes) => changes.filter((other) => other !== change))

    yield* Effect.failCause(sent.cause)

    return
  }

  registry.update(data.changes, (changes) =>
    changes.map((other) => (other === change ? { ...change, state: 'refreshing' } : other)),
  )
  onSaved?.()
  yield* reloadAccountData(registry, data)
})

export const failureOf = <Value>(result: AsyncResult.AsyncResult<Value, LibraryError>) =>
  AsyncResult.isFailure(result) ? Cause.findErrorOption(result.cause) : Option.none()
