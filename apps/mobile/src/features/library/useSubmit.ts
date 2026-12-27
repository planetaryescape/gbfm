import { RegistryContext } from '@effect/atom-react'
import { Effect, Redacted } from 'effect'
import { useContext, useEffect, useRef, useState } from 'react'

import { authState } from '@/store/auth'
import type { Session } from '@/store/useSession'

/** Sends one request at a time. Leaving the screen lets it finish but ignores the answer. */
export function useSubmit(session: Session | null) {
  const registry = useContext(RegistryContext)

  const owns = () => {
    if (!session) return false
    const { user, sessionToken } = registry.get(authState)

    return user?.id === session.identity && sessionToken === Redacted.value(session.token)
  }

  const owner = useRef({ mounted: false, sending: false })
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const lifetime = owner.current
    lifetime.mounted = true

    return () => {
      lifetime.mounted = false
    }
  }, [])

  const submit = <Value, Failure>(
    request: Effect.Effect<Value, Failure>,
    answers: {
      readonly onSuccess: (value: Value) => void
      readonly onFailure: (error: Failure) => void
    },
  ) => {
    if (owner.current.sending || !owns()) return
    owner.current.sending = true
    setBusy(true)

    const finish = (answer: () => void) => {
      owner.current.sending = false

      if (!owner.current.mounted || !owns()) return
      setBusy(false)
      answer()
    }

    Effect.runFork(
      request.pipe(
        Effect.match({
          onSuccess: (value) => finish(() => answers.onSuccess(value)),
          onFailure: (error) => finish(() => answers.onFailure(error)),
        }),
      ),
    )
  }

  return { busy, submit }
}
