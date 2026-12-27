import { Effect } from 'effect'
import { useEffect, useRef, useState } from 'react'

import { idleLoginSubmission, LoginSubmission, submitLogin } from './loginSubmission'

export function useLoginSubmission() {
  const [submission, setSubmission] = useState<LoginSubmission>(idleLoginSubmission)
  const owner = useRef({ mounted: false, submitting: false, controller: new AbortController() })

  useEffect(() => {
    const lifetime = owner.current
    lifetime.mounted = true

    return () => {
      lifetime.mounted = false
      lifetime.submitting = false
      lifetime.controller.abort()
    }
  }, [])

  const submit = <A, E>(request: Effect.Effect<A, E>, onDone: () => void) => {
    if (!owner.current.mounted || owner.current.submitting) return null
    const controller = new AbortController()
    owner.current.controller = controller
    owner.current.submitting = true

    const owns = () =>
      owner.current.mounted && owner.current.controller === controller && !controller.signal.aborted

    return Effect.runPromiseExit(
      submitLogin(
        request,
        (update) => {
          if (owns()) setSubmission((current) => (owns() ? update(current) : current))
        },
        () => {
          if (owns()) onDone()
        },
      ).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (owner.current.controller === controller) owner.current.submitting = false
          }),
        ),
      ),
      { signal: controller.signal },
    )
  }

  const error = LoginSubmission.$match(submission, {
    Idle: () => null,
    Submitting: () => null,
    Failed: ({ message }) => message,
  })

  return { busy: LoginSubmission.$is('Submitting')(submission), error, submit }
}
