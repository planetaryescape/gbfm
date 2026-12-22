import { Effect, Option, Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

export interface CacheStoragePort {
  readonly readSync: (key: string) => string | null
  readonly writeSync: (key: string, value: string) => void
  readonly removeSync: (key: string) => void
}

const sanitizeKey = (key: string) => key.replace(/[^a-zA-Z0-9._-]/g, '_')

const webFallbackStorage: CacheStoragePort = {
  readSync: (key) => {
    const safeKey = sanitizeKey(key)

    try {
      return globalThis.localStorage?.getItem(`gbfm:cache:${safeKey}`) ?? null
    } catch {
      return null
    }
  },
  writeSync: (key, value) => {
    const safeKey = sanitizeKey(key)

    try {
      globalThis.localStorage?.setItem(`gbfm:cache:${safeKey}`, value)
    } catch {
      /* ignore cache write failure */
    }
  },
  removeSync: (key) => {
    const safeKey = sanitizeKey(key)

    try {
      globalThis.localStorage?.removeItem(`gbfm:cache:${safeKey}`)
    } catch {
      /* ignore cache remove failure */
    }
  },
}

let activeStorage: CacheStoragePort = webFallbackStorage

export const registerDiskCacheStorage = (storage: CacheStoragePort): void => {
  activeStorage = storage
}

export const readCachedSync = <A, I>(
  key: string,
  schema: Schema.Codec<A, I>,
  storage: CacheStoragePort = activeStorage,
): A | null => {
  const raw = storage.readSync(key)

  if (!raw) return null

  try {
    const parsed: unknown = JSON.parse(raw)
    const decoded = Schema.decodeUnknownOption(schema)(parsed)

    if (Option.isSome(decoded)) return decoded.value
    storage.removeSync(key)

    return null
  } catch {
    storage.removeSync(key)

    return null
  }
}

export const writeCachedSync = <A, I>(
  key: string,
  schema: Schema.Codec<A, I>,
  value: A,
  storage: CacheStoragePort = activeStorage,
): void => {
  try {
    const encoded = Schema.encodeSync(schema)(value)
    storage.writeSync(key, JSON.stringify(encoded))
  } catch {
    /* ignore serialization failures */
  }
}

export const makeCachedAtom = <A, I, E>(
  key: string,
  schema: Schema.Codec<A, I>,
  fetchEffect: Effect.Effect<A, E>,
  storage?: CacheStoragePort,
) => {
  const resolveStorage = () => storage ?? activeStorage
  let latestCached = readCachedSync(key, schema, resolveStorage())

  const cachedFetch = fetchEffect.pipe(
    Effect.tap((value) =>
      Effect.sync(() => {
        latestCached = value
        writeCachedSync(key, schema, value, resolveStorage())
      }),
    ),
    Effect.catch((error) => {
      const current = latestCached ?? readCachedSync(key, schema, resolveStorage())

      return current !== null ? Effect.succeed(current) : Effect.fail(error)
    }),
  )

  return latestCached !== null
    ? Atom.make(cachedFetch, { initialValue: latestCached }).pipe(Atom.keepAlive)
    : Atom.make(cachedFetch).pipe(Atom.keepAlive)
}
