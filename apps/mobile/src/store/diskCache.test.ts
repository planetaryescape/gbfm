import { Effect, Schema } from 'effect'
import { AsyncResult, AtomRegistry } from 'effect/reactivity'
import { describe, expect, test } from 'vitest'

import { makeCachedAtom, readCachedSync, writeCachedSync, type CacheStoragePort } from './diskCache'

const ItemSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
})

const makeMemoryPort = (initial: Record<string, string> = {}): CacheStoragePort => {
  const map = new Map(Object.entries(initial))

  return {
    readSync: (key) => map.get(key) ?? null,
    writeSync: (key, value) => {
      map.set(key, value)
    },
    removeSync: (key) => {
      map.delete(key)
    },
  }
}

describe('diskCache', () => {
  test('round-trips schema-backed values and discards corrupt entries', () => {
    const port = makeMemoryPort({ corrupt: '{not-json', wrong: JSON.stringify({ id: 123 }) })

    expect(readCachedSync('corrupt', ItemSchema, port)).toBeNull()
    expect(port.readSync('corrupt')).toBeNull()
    expect(readCachedSync('wrong', ItemSchema, port)).toBeNull()
    expect(port.readSync('wrong')).toBeNull()

    writeCachedSync('ok', ItemSchema, { id: 'a', title: 'Jazz' }, port)
    expect(readCachedSync('ok', ItemSchema, port)).toEqual({ id: 'a', title: 'Jazz' })
  })

  test('makeCachedAtom hydrates synchronously from disk and survives offline refresh failure', async () => {
    const port = makeMemoryPort()
    writeCachedSync('mix', ItemSchema, { id: 'cached', title: 'Cached Mix' }, port)

    const atom = makeCachedAtom('mix', ItemSchema, Effect.fail('offline'), port)

    const registry = AtomRegistry.make()

    try {
      const immediate = registry.get(atom)
      expect(AsyncResult.isSuccess(immediate)).toBe(true)
      expect(AsyncResult.getOrElse(immediate, () => null)).toEqual({
        id: 'cached',
        title: 'Cached Mix',
      })

      await new Promise((resolve) => setTimeout(resolve, 10))
      const afterOffline = registry.get(atom)
      expect(AsyncResult.isSuccess(afterOffline)).toBe(true)
      expect(AsyncResult.getOrElse(afterOffline, () => null)).toEqual({
        id: 'cached',
        title: 'Cached Mix',
      })
    } finally {
      registry.dispose()
    }
  })

  test('makeCachedAtom persists refreshed network responses to disk', async () => {
    const port = makeMemoryPort()

    const atom = makeCachedAtom(
      'mix',
      ItemSchema,
      Effect.succeed({ id: 'fresh', title: 'Fresh Mix' }),
      port,
    )

    const registry = AtomRegistry.make()

    try {
      registry.get(atom)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(readCachedSync('mix', ItemSchema, port)).toEqual({ id: 'fresh', title: 'Fresh Mix' })
    } finally {
      registry.dispose()
    }
  })
})
