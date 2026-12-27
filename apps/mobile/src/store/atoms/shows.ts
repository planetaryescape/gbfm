import { GetAllShowsResponse } from '@gbfm/api/shows'
import { Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import { useMemo } from 'react'

import { getShows, getVisibleShows } from '@/api/shows'
import { useAuthStore } from '@/store/auth'
import { makeCachedAtom } from '@/store/diskCache'

const ShowsCacheSchema = GetAllShowsResponse.fields.data

export const showsAtom = makeCachedAtom('home-shows-v1', ShowsCacheSchema, getShows)

export const useShowsAtom = () => {
  const { user, sessionToken } = useAuthStore((session) => session)
  const identity = user?.id

  return useMemo(
    () =>
      identity && sessionToken
        ? Atom.make(getVisibleShows(Redacted.make(sessionToken)))
        : showsAtom,
    [identity, sessionToken],
  )
}
