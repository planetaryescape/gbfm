import { Effect } from 'effect'
import { AsyncResult, AtomRegistry } from 'effect/reactivity'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { makeSearchAtoms } from './search'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

type Request = {
  readonly query: string
  readonly signal: AbortSignal
  readonly finish: (results: string) => void
}

const openSearch = () => {
  const requests: Array<Request> = []

  const atoms = makeSearchAtoms((query) =>
    Effect.promise(
      (signal) =>
        new Promise<string>((finish) => {
          requests.push({ query, signal, finish })
        }),
    ),
  )

  const registry = AtomRegistry.make()
  registry.mount(atoms.results)

  return {
    requests,
    type: (query: string) => registry.set(atoms.query, query),
    shown: () => AsyncResult.getOrElse(registry.get(atoms.results), () => null),
  }
}

test('typing sends one request for the text the listener settled on', async () => {
  const search = openSearch()

  search.type('am')
  await vi.advanceTimersByTimeAsync(200)
  search.type('ambi')
  await vi.advanceTimersByTimeAsync(200)
  search.type(' ambient ')
  await vi.advanceTimersByTimeAsync(299)
  expect(search.requests).toHaveLength(0)

  await vi.advanceTimersByTimeAsync(1)
  expect(search.requests.map((request) => request.query)).toEqual(['ambient'])
})

test('a new query aborts the request in flight and its late answer is ignored', async () => {
  const search = openSearch()

  search.type('ambient')
  await vi.advanceTimersByTimeAsync(300)
  search.type('techno')
  expect(search.requests[0]?.signal.aborted).toBe(true)

  await vi.advanceTimersByTimeAsync(300)
  search.requests[1]?.finish('techno results')
  search.requests[0]?.finish('ambient results')
  await vi.advanceTimersByTimeAsync(0)

  expect(search.shown()).toEqual({ query: 'techno', results: 'techno results' })
})

test('clearing the field cancels the search and drops its results', async () => {
  const search = openSearch()

  search.type('ambient')
  await vi.advanceTimersByTimeAsync(300)
  search.requests[0]?.finish('ambient results')
  await vi.advanceTimersByTimeAsync(0)
  expect(search.shown()).toEqual({ query: 'ambient', results: 'ambient results' })

  search.type('techno')
  await vi.advanceTimersByTimeAsync(300)
  search.type('  ')
  expect(search.requests[1]?.signal.aborted).toBe(true)
  expect(search.shown()).toBeNull()
})
