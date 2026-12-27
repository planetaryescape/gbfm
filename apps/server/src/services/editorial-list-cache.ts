import { Cause, Clock, Context, Effect, Layer, Option } from 'effect'

export interface EditorialListQuery {
  readonly limit: number
  readonly offset: number
  readonly tag?: string
}

export interface EditorialListCache {
  readonly read: (query: EditorialListQuery) => Effect.Effect<Option.Option<CachedEditorialList>>
  readonly write: (query: EditorialListQuery, body: string) => Effect.Effect<void>
}

export const EditorialListCache = Context.Service<EditorialListCache>('EditorialListCache')

export interface CachedEditorialList {
  readonly body: string
  readonly ageSeconds: number
}

export const EditorialListCacheUnavailableLayer = Layer.succeed(EditorialListCache, {
  read: () => Effect.succeed(Option.none<CachedEditorialList>()),
  write: () => Effect.void,
})

export interface EditorialCacheStorage {
  readonly match: (key: string) => Promise<Response | undefined>
  readonly put: (key: string, response: Response) => Promise<void>
}

const CACHED_AT_HEADER = 'x-gbfm-cached-at'

const MAX_AGE_SECONDS = 60

const parseNonNegativeInteger = (value: string | null) =>
  value !== null && /^\d+$/.test(value.trim()) ? Number(value.trim()) : undefined

const computeAgeSeconds = (headers: Headers, now: number) => {
  const rawCachedAt = headers.get(CACHED_AT_HEADER)

  let timestampAge: number | undefined

  if (rawCachedAt !== null) {
    const cachedAt = parseNonNegativeInteger(rawCachedAt)

    if (cachedAt === undefined) return undefined
    timestampAge = Math.floor((now - cachedAt) / 1000)
  } else {
    const createdAt = Date.parse(headers.get('date') ?? '')

    if (Number.isFinite(createdAt)) timestampAge = Math.floor((now - createdAt) / 1000)
  }

  const headerAge = parseNonNegativeInteger(headers.get('age'))

  if (timestampAge === undefined) return headerAge

  if (timestampAge < 0) return undefined

  return headerAge === undefined ? timestampAge : Math.max(timestampAge, headerAge)
}

export const EditorialListCacheLayer = (
  storage: EditorialCacheStorage,
  namespace: { readonly origin: string; readonly release: string },
) => {
  const key = (query: EditorialListQuery) => {
    const url = new URL(
      `/__gbfm/editorials/${encodeURIComponent(namespace.release)}`,
      namespace.origin,
    )

    url.searchParams.set('limit', String(query.limit))
    url.searchParams.set('offset', String(query.offset))

    if (query.tag !== undefined) url.searchParams.set('tag', query.tag)

    return url.href
  }

  return Layer.succeed(EditorialListCache, {
    read: Effect.fn('editorialCache.read')(function* (query) {
      return yield* Effect.gen(function* () {
        const response = yield* Effect.tryPromise({
          try: () => storage.match(key(query)),
          catch: (cause) => new Cause.UnknownError(cause, 'An error occurred in Effect.tryPromise'),
        })

        if (!response) return Option.none<CachedEditorialList>()
        const now = yield* Clock.currentTimeMillis
        const ageSeconds = computeAgeSeconds(response.headers, now)

        if (
          ageSeconds === undefined ||
          !Number.isFinite(ageSeconds) ||
          ageSeconds < 0 ||
          ageSeconds >= MAX_AGE_SECONDS
        )
          return Option.none<CachedEditorialList>()

        const body = yield* Effect.tryPromise({
          try: () => response.text(),
          catch: (cause) => new Cause.UnknownError(cause, 'An error occurred in Effect.tryPromise'),
        })

        return Option.some({ body, ageSeconds })
      }).pipe(
        Effect.catch(() =>
          Effect.logWarning('Editorial list cache unavailable', { operation: 'read' }).pipe(
            Effect.as(Option.none<CachedEditorialList>()),
          ),
        ),
      )
    }),
    write: Effect.fn('editorialCache.write')(function* (query, body) {
      const now = yield* Clock.currentTimeMillis
      yield* Effect.tryPromise({
        try: () =>
          storage.put(
            key(query),
            new Response(body, {
              headers: {
                'content-type': 'application/json',
                'cache-control': `public, max-age=${MAX_AGE_SECONDS}`,
                date: new Date(now).toUTCString(),
                [CACHED_AT_HEADER]: String(now),
              },
            }),
          ),
        catch: (cause) => new Cause.UnknownError(cause, 'An error occurred in Effect.tryPromise'),
      }).pipe(
        Effect.catch(() =>
          Effect.logWarning('Editorial list cache unavailable', { operation: 'write' }),
        ),
      )
    }),
  })
}
