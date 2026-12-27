import { GetShowEpisodesResponse } from '@gbfm/api/shows'
import { Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import { useMemo } from 'react'

import { getShowEpisodes, getVisibleShowEpisodes } from '@/api/shows'
import { useAuthStore } from '@/store/auth'
import { makeCachedAtom } from '@/store/diskCache'

const EpisodesCacheSchema = GetShowEpisodesResponse.fields.data

export const episodesFamily = Atom.family((slug: string) =>
  makeCachedAtom(`show-episodes-v1-${slug}`, EpisodesCacheSchema, getShowEpisodes(slug)),
)

export const useEpisodesAtom = (slug: string) => {
  const { user, sessionToken } = useAuthStore((session) => session)
  const identity = user?.id

  return useMemo(
    () =>
      identity && sessionToken
        ? Atom.make(getVisibleShowEpisodes(slug, Redacted.make(sessionToken)))
        : episodesFamily(slug),
    [identity, sessionToken, slug],
  )
}
