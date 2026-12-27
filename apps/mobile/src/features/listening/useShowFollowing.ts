import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Effect, Exit } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import { randomUUID } from 'expo-crypto'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'

import { getFollowing, saveFollowing } from '@/api/showFollowing'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useSession } from '@/store/useSession'

export const useShowFollowing = (showId: string, title: string) => {
  const session = useSession()
  const router = useRouter()

  const atom = useMemo(
    () =>
      session ? Atom.make(getFollowing(showId, session.token)) : Atom.make(Effect.succeed(false)),
    [session, showId],
  )

  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  const lifetime = useMemo(
    () => ({ active: true, saving: false, controller: new AbortController() }),
    [atom],
  )
  const latestLifetime = useRef(lifetime)
  latestLifetime.current = lifetime

  useEffect(() => {
    lifetime.active = true
    lifetime.controller = new AbortController()

    return () => {
      lifetime.active = false
      lifetime.controller.abort()
    }
  }, [lifetime])

  const [change, setChange] = useState<{
    readonly scope: typeof atom
    readonly following: boolean
    readonly saving: boolean
  } | null>(null)

  const current = change?.scope === atom ? change : null
  const following = current?.following ?? AsyncResult.getOrElse(result, () => false)
  const busy = current?.saving === true || AsyncResult.isInitial(result)
  const unavailable = current === null && AsyncResult.isFailure(result)

  const toggle = useCallback(() => {
    if (!session) {
      router.push(routes.signIn)

      return
    }

    if (busy || lifetime.saving || !lifetime.active) return
    if (AsyncResult.isFailure(result) && current === null) {
      refresh()

      return
    }

    const target = !following
    lifetime.saving = true
    void haptics.tap()
    setChange({ scope: atom, following: target, saving: true })
    void Effect.runPromiseExit(
      saveFollowing({ showId, following: target, requestId: randomUUID() }, session.token),
      { signal: lifetime.controller.signal },
    ).then((exit) => {
      lifetime.saving = false
      if (!lifetime.active || latestLifetime.current !== lifetime) return
      const saved = Exit.isSuccess(exit)
      setChange((latest) =>
        latest?.scope === atom
          ? saved
            ? { scope: atom, following: target, saving: false }
            : null
          : latest,
      )

      if (saved) return
      refresh()
      Alert.alert(
        target ? `Could not follow ${title}` : `Could not unfollow ${title}`,
        'Check your connection and try again.',
      )
    })
  }, [atom, busy, current, following, lifetime, refresh, result, router, session, showId, title])

  return { following, busy, unavailable, toggle }
}
