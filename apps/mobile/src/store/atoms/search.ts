import { Effect } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { searchEverything } from '@/api/search'

/** A new query rebuilds `results`, which interrupts the wait or request it replaces. */
export const makeSearchAtoms = <Results, E>(
  search: (query: string) => Effect.Effect<Results, E>,
) => {
  const query = Atom.make('')
  const trimmed = Atom.make((get) => get(query).trim())

  const results = Atom.make((get) => {
    const text = get(trimmed)

    return Effect.gen(function* () {
      if (!text) return null
      yield* Effect.sleep('300 millis')

      return { query: text, results: yield* search(text) }
    })
  })

  return { query, results }
}

export const { query: searchQueryAtom, results: searchResultsAtom } =
  makeSearchAtoms(searchEverything)
