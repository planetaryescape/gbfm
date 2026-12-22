import { CompiledEditorialPostResponse } from '@gbfm/api/post'
import { noJourneys, type JourneyObserver } from '@gbfm/observability/callbacks'
import { Effect, Exit, Match } from 'effect'
import { useEffect, useState } from 'react'

import { type loadEditorial, readEditorial } from '@/api/editorialReader'
import { readCachedSync, writeCachedSync } from '@/store/diskCache'

type Editorial = Effect.Success<ReturnType<typeof loadEditorial>>

export type EditorialState =
  | { readonly status: 'loading' }
  | { readonly status: 'missing' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'ready'; readonly post: Editorial }

const editorialCacheKey = (slug: string) => `editorial-post-v1-${slug}`

const initialEditorialState = (slug: string, useCache: boolean): EditorialState => {
  if (!useCache) return { status: 'loading' }
  const cached = readCachedSync(editorialCacheKey(slug), CompiledEditorialPostResponse)

  return cached ? { status: 'ready', post: cached } : { status: 'loading' }
}

export const useEditorial = (
  slug: string,
  read: typeof readEditorial = readEditorial,
  journeys: JourneyObserver = noJourneys,
): EditorialState => {
  const useCache = read === readEditorial

  const [state, setState] = useState<{ readonly slug: string; readonly value: EditorialState }>(
    () => ({
      slug,
      value: initialEditorialState(slug, useCache),
    }),
  )

  if (state.slug !== slug) setState({ slug, value: initialEditorialState(slug, useCache) })

  useEffect(() => {
    const controller = new AbortController()

    const cached = useCache
      ? readCachedSync(editorialCacheKey(slug), CompiledEditorialPostResponse)
      : null

    const finish = journeys.start('editorial.open')

    if (cached) finish('succeeded')

    void Effect.runPromiseExit(
      read(slug).pipe(
        Effect.tap((post) =>
          Effect.sync(() => {
            if (useCache)
              writeCachedSync(editorialCacheKey(slug), CompiledEditorialPostResponse, post)
          }),
        ),
        Effect.map((post): EditorialState => ({ status: 'ready', post })),
        Effect.catchTag('EditorialMissing', () =>
          Effect.succeed<EditorialState>({ status: 'missing' }),
        ),
        Effect.orElseSucceed((): EditorialState =>
          cached ? { status: 'ready', post: cached } : { status: 'unavailable' },
        ),
      ),
      { signal: controller.signal },
    ).then((exit) => {
      if (controller.signal.aborted) {
        finish('canceled')

        return
      }

      const next: EditorialState = Exit.isSuccess(exit)
        ? exit.value
        : cached
          ? { status: 'ready', post: cached }
          : { status: 'unavailable' }

      finish(
        Match.value(next.status).pipe(
          Match.when('ready', () => 'succeeded' as const),
          Match.when('missing', () => 'empty' as const),
          Match.orElse(() => 'failed' as const),
        ),
      )
      setState({ slug, value: next })
    })

    return () => {
      controller.abort()
      finish('canceled')
    }
  }, [slug, read, journeys, useCache])

  return state.slug === slug ? state.value : initialEditorialState(slug, useCache)
}
