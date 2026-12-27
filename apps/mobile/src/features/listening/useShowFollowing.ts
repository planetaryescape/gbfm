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

  const lifetime = useRef<{
    readonly scope: typeof atom
    readonly controller: AbortController
  } | null>(null)

  const pending = useRef<AbortController | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const owner = { scope: atom, controller }
    lifetime.current = owner

    return () => {
      controller.abort()

      if (lifetime.current === owner) lifetime.current = null
    }
  }, [atom])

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

    const owner = lifetime.current

    if (
      busy ||
      owner?.scope !== atom ||
      owner.controller.signal.aborted ||
      pending.current === owner.controller
    )
      return

    if (AsyncResult.isFailure(result) && current === null) {
      refresh()

      return
    }

    const target = !following
    pending.current = owner.controller
    void haptics.tap()
    setChange({ scope: atom, following: target, saving: true })
    void Effect.runPromiseExit(
      saveFollowing({ showId, following: target, requestId: randomUUID() }, session.token),
      { signal: owner.controller.signal },
    ).then((exit) => {
      if (pending.current === owner.controller) pending.current = null

      if (owner.controller.signal.aborted || lifetime.current !== owner) return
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
  }, [atom, busy, current, following, refresh, result, router, session, showId, title])

  return { following, busy, unavailable, toggle }
}
