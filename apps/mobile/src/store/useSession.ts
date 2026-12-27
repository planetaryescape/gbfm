import { Redacted } from 'effect'
import { useMemo } from 'react'

import { useAuthStore } from './auth'

export type Session = {
  readonly identity: string
  readonly token: Redacted.Redacted
}

export const useSession = (): Session | null => {
  const identity = useAuthStore((session) => session.user?.id ?? null)
  const sessionToken = useAuthStore((session) => session.sessionToken)

  return useMemo(
    () => (identity && sessionToken ? { identity, token: Redacted.make(sessionToken) } : null),
    [identity, sessionToken],
  )
}
