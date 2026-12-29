import { AtomRegistry } from 'effect/reactivity'
import { expect, test } from 'vitest'

import { registerDiskCacheStorage } from '@/store/diskCache'

import { recentSearchesAtom, rememberSearch } from './searchHistory'

test('a repeated search moves to the front instead of appearing twice', () => {
  expect(rememberSearch(['jazz', 'Ambient', 'dub'], ' ambient ')).toEqual([
    'ambient',
    'jazz',
    'dub',
  ])
  expect(rememberSearch(['jazz'], '   ')).toEqual(['jazz'])
})

test('only the latest eight searches are kept', () => {
  const searches = ['1', '2', '3', '4', '5', '6', '7', '8', '9'].reduce<ReadonlyArray<string>>(
    rememberSearch,
    [],
  )

  expect(searches).toEqual(['9', '8', '7', '6', '5', '4', '3', '2'])
})

test('searches return after a restart, and clearing them removes the saved copy', () => {
  const files = new Map<string, string>()

  registerDiskCacheStorage({
    readSync: (key) => files.get(key) ?? null,
    writeSync: (key, value) => void files.set(key, value),
    removeSync: (key) => void files.delete(key),
  })

  AtomRegistry.make().set(recentSearchesAtom, ['dub', 'jazz'])
  const restarted = AtomRegistry.make()
  expect(restarted.get(recentSearchesAtom)).toEqual(['dub', 'jazz'])

  restarted.set(recentSearchesAtom, [])
  expect(AtomRegistry.make().get(recentSearchesAtom)).toEqual([])
  expect([...files.values()].join()).not.toContain('jazz')
})
