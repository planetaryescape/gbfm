import { AudioResponse } from '@gbfm/api/audio'
import { Effect, Redacted, Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import { useMemo } from 'react'

import { getFeaturedMix, getVisibleDraftMixes, getVisibleFeaturedMix } from '@/api/audio'
import { useAuthStore } from '@/store/auth'
import { makeCachedAtom } from '@/store/diskCache'

const FeaturedMixCacheSchema = Schema.NullOr(AudioResponse)

export const featuredMixAtom = makeCachedAtom(
  'home-featured-mix-v1',
  FeaturedMixCacheSchema,
  getFeaturedMix,
)

export const useFeaturedMixAtom = () => {
  const { user, sessionToken } = useAuthStore((session) => session)
  const identity = user?.id

  return useMemo(
    () =>
      identity && sessionToken
        ? Atom.make(getVisibleFeaturedMix(Redacted.make(sessionToken)))
        : featuredMixAtom,
    [identity, sessionToken],
  )
}

export const useDraftMixesAtom = () => {
  const { user, sessionToken } = useAuthStore((session) => session)
  const identity = user?.id

  return useMemo(
    () =>
      identity && sessionToken
        ? Atom.make(getVisibleDraftMixes(Redacted.make(sessionToken)))
        : Atom.make(Effect.succeed([])),
    [identity, sessionToken],
  )
}
