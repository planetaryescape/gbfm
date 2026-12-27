import { RegistryContext, useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Effect, Exit } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import { randomUUID } from 'expo-crypto'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Alert } from 'react-native'

import { getFollowing, saveFollowing } from '@/api/showFollowing'
import { haptics } from '@/feedback/haptics'
import { signInFor } from '@/navigation/loginIntent'
import { membershipScope, writeMembership } from '@/store/membership'
import { useSession, type Session } from '@/store/useSession'

const signedOut = Atom.make(Effect.succeed(false))

const followingFamily = Atom.family(
  ({ session, showId }: { readonly session: Session; readonly showId: string }) =>
    Atom.make((get) => {
      const scope = membershipScope(session)
      get(scope.version)

      return get(scope.active) ? getFollowing(showId, session.token) : Effect.succeed(false)
    }),
)

export const useShowFollowing = (showId: string, title: string, slug: string) => {
  const session = useSession()
  const router = useRouter()
  const registry = useContext(RegistryContext)

  const atom = useMemo(
    () => (session ? followingFamily({ session, showId }) : signedOut),
    [session, showId],
  )

  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)

  useFocusEffect(
    useCallback(() => {
      if (!AsyncResult.isInitial(registry.get(atom))) refresh()
    }, [atom, registry, refresh]),
  )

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
  const busy = current?.saving === true || AsyncResult.isWaiting(result)
  const unavailable = current === null && AsyncResult.isFailure(result)

  const toggle = useCallback(() => {
    if (!session) {
      router.push(signInFor({ kind: 'show-follow', slug }))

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
      writeMembership(
        registry,
        session,
        `show:${showId}`,
        saveFollowing({ showId, following: target, requestId: randomUUID() }, session.token),
      ),
      { signal: owner.controller.signal },
    ).then((exit) => {
      if (pending.current === owner.controller) pending.current = null

      if (
        owner.controller.signal.aborted ||
        lifetime.current !== owner ||
        !registry.get(membershipScope(session).active)
      )
        return
      const saved = Exit.isSuccess(exit)
      setChange((latest) => (latest?.scope === atom ? null : latest))

      if (saved) return
      refresh()
      Alert.alert(
        target ? `Could not follow ${title}` : `Could not unfollow ${title}`,
        'Check your connection and try again.',
      )
    })
  }, [
    atom,
    busy,
    current,
    following,
    refresh,
    result,
    router,
    session,
    showId,
    title,
    registry,
    slug,
  ])

  return { following, busy, unavailable, toggle }
}
