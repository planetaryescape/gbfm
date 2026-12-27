import { Effect } from 'effect'
import { useLayoutEffect, useRef } from 'react'

import type { Profile } from '@/api/account'
import { useAuthStore, useSetAuth } from '@/store/auth'

type SavedProfile = Pick<Profile, 'email' | 'username' | 'image' | 'emailVerified'>

export const useUpdateSessionUser = () => {
  const { user, sessionToken } = useAuthStore((session) => session)
  const setAuth = useSetAuth()
  const current = useRef({ user, sessionToken })

  useLayoutEffect(() => {
    current.current = { user, sessionToken }
  }, [user, sessionToken])

  return (profile: SavedProfile | null) =>
    Effect.suspend(() =>
      profile &&
      user &&
      sessionToken &&
      current.current.user?.id === user.id &&
      current.current.sessionToken === sessionToken
        ? setAuth({
            sessionToken,
            user: {
              ...user,
              email: profile.email,
              username: profile.username ?? user.username,
              avatarUrl: profile.image,
              verified: profile.emailVerified,
            },
          }).pipe(Effect.ignore)
        : Effect.void,
    )
}
