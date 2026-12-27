import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { readCachedSync, writeCachedSync } from '@/store/diskCache'

const key = 'recent-searches-v1'

const RecentSearches = Schema.Array(Schema.String)

const limit = 8

export const rememberSearch = (
  searches: ReadonlyArray<string>,
  query: string,
): ReadonlyArray<string> => {
  const text = query.trim()

  if (!text) return searches

  return [text, ...searches.filter((search) => search.toLowerCase() !== text.toLowerCase())].slice(
    0,
    limit,
  )
}

export const recentSearchesAtom = Atom.writable<ReadonlyArray<string>, ReadonlyArray<string>>(
  () => readCachedSync(key, RecentSearches) ?? [],
  (ctx, searches) => {
    writeCachedSync(key, RecentSearches, searches)
    ctx.setSelf(searches)
  },
).pipe(Atom.keepAlive)
