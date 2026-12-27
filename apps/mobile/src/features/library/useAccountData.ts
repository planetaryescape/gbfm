import { RegistryContext } from '@effect/atom-react'
import { Effect, Redacted } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { useFocusEffect } from 'expo-router'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import type { LibraryError } from '@/api/libraryRequest'
import { authState } from '@/store/auth'
import type { Session } from '@/store/useSession'

import { commitChange, reloadAccountData, type AccountData } from './accountData'
import { useLibraryFailure } from './useLibraryFailure'

type AccountChange<Value> = {
  readonly key: string
  readonly apply: (value: Value) => Value
  readonly request: Effect.Effect<unknown, LibraryError>
  readonly onSaved?: () => void
}

export function useAccountData<Value>(
  family: (session: Session) => AccountData<Value>,
  session: Session,
) {
  const registry = useContext(RegistryContext)
  const showFailure = useLibraryFailure()
  const data = useMemo(() => family(session), [family, session])
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(false)

  useEffect(() => {
    mounted.current = true

    const unsubscribe = registry.subscribe(data.active, (active) => {
      if (!active) registry.set(data.changes, [])
    })

    return () => {
      mounted.current = false
      unsubscribe()
    }
  }, [registry, data])

  const reload = useCallback(
    () => Effect.runPromise(reloadAccountData(registry, data)),
    [registry, data],
  )

  const refresh = () => {
    setRefreshing(true)
    void reload().finally(() => setRefreshing(false))
  }

  const commit = (change: AccountChange<Value>) => {
    const owns = () => {
      const { user, sessionToken } = registry.get(authState)

      return user?.id === session.identity && sessionToken === Redacted.value(session.token)
    }

    Effect.runFork(
      commitChange(registry, data, {
        ...change,
        owns,
        onSaved: () => {
          if (mounted.current) change.onSaved?.()
        },
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => showFailure(error)).pipe(
            Effect.andThen(reloadAccountData(registry, data)),
          ),
        ),
      ),
    )
  }

  return { data, reload, refresh, refreshing, commit }
}

export function useReloadOnFocus<Value>(data: AccountData<Value>, reload: () => Promise<void>) {
  const registry = useContext(RegistryContext)

  useFocusEffect(
    useCallback(() => {
      if (!AsyncResult.isWaiting(registry.get(data.source))) void reload()
    }, [registry, data, reload]),
  )
}
