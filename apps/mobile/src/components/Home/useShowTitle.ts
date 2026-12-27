import { Data, Effect, Exit, Match, Predicate, Redacted } from 'effect'
import { useEffect, useMemo, useState } from 'react'

import { getVisibleShow } from '@/api/shows'

import { showTitleForIdentity } from './showTitle'

type ShowTitle = Data.TaggedEnum<{
  Ready: { readonly title: string; readonly draft: boolean }
  Missing: { readonly reason: 'not-found' }
  Unavailable: { readonly reason: 'unavailable' }
}>

export const ShowTitle = Data.taggedEnum<ShowTitle>()

type LoadShowTitle = (slug: string, sessionToken: string) => Promise<ShowTitle>

export const readShowTitle: LoadShowTitle = async (slug, token) => {
  const result = await Effect.runPromiseExit(
    getVisibleShow(slug, Redacted.make(token)).pipe(
      Effect.match({
        onSuccess: (show): ShowTitle => ShowTitle.Ready({ title: show.title, draft: show.draft }),
        onFailure: (error): ShowTitle =>
          Predicate.isTagged(error, 'NotFound')
            ? ShowTitle.Missing({ reason: 'not-found' })
            : ShowTitle.Unavailable({ reason: 'unavailable' }),
      }),
    ),
  )

  return Exit.isSuccess(result) ? result.value : ShowTitle.Unavailable({ reason: 'unavailable' })
}

export const useShowTitle = (
  slug: string,
  publicTitle: string | undefined,
  identity: string | null,
  sessionToken: string | null,
  load: LoadShowTitle = readShowTitle,
) => {
  const scope = useMemo(() => ({ identity, sessionToken, slug }), [identity, sessionToken, slug])

  const [loaded, setLoaded] = useState<{
    readonly scope: typeof scope
    readonly value: ShowTitle
  } | null>(null)

  useEffect(() => {
    if (publicTitle || !identity || identity === 'anonymous' || !sessionToken) return undefined
    let current = true

    void load(slug, sessionToken).then((value) => {
      if (current) setLoaded({ scope, value })
    })

    return () => {
      current = false
    }
  }, [identity, load, publicTitle, scope, sessionToken, slug])

  if (publicTitle) return publicTitle

  if (!loaded || loaded.scope !== scope || !identity || !sessionToken) return ''

  return Match.valueTags(loaded.value, {
    Ready: (show) =>
      showTitleForIdentity(publicTitle, slug, identity, sessionToken, {
        identity,
        sessionToken,
        slug,
        title: show.title,
        draft: show.draft,
      }),
    Missing: () => 'Show not found',
    Unavailable: () => 'Show unavailable',
  })
}
