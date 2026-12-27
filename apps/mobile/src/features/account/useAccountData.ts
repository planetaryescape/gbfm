import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Effect, type Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import { useMemo } from 'react'

import { type AuthConnection, signedInConnection } from '@/api/account'

export const useAccountData = <A, E>(
  token: Redacted.Redacted,
  load: (connection: AuthConnection) => Effect.Effect<A, E>,
) => {
  const atom = useMemo(
    () => Atom.make(signedInConnection(token).pipe(Effect.flatMap(load))),
    [token, load],
  )

  return { result: useAtomValue(atom), refresh: useAtomRefresh(atom) }
}
