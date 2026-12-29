import { Effect } from 'effect'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'

import { readerAction } from './readerAction'
import { readerJumpSession } from './readerJumpSession'
import { ReaderEvent } from './readerState'
import { readerConnection } from './useTweetReader'

export function useReaderJump({
  sessionToken,
  current,
  go,
}: {
  readonly sessionToken: string | null
  readonly current: string | null
  readonly go: (slug: string | null) => void
}) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const lifetime = useMemo(() => readerJumpSession(current, sessionToken), [current, sessionToken])

  useFocusEffect(
    useCallback(() => {
      const blur = lifetime.focus()

      return () => {
        blur()
        setBusy(false)
      }
    }, [lifetime]),
  )

  const run = (kind: 'random' | 'reset') => {
    const request = lifetime.start(kind)

    if (!request) return
    const { controller } = request
    setBusy(true)
    setNotice(null)

    const work = readerAction(readerConnection(request.sessionToken), {
      kind,
      current: request.current,
      request: 0,
      controller,
      acceptsResult: (_, controller) => lifetime.accepts(controller),
      dispatch: (event) => {
        if (ReaderEvent.$is('Notice')(event)) setNotice(event.message)
      },
      go,
    })

    void Effect.runPromiseExit(work, { signal: controller.signal }).then(() => {
      if (!lifetime.finish(controller)) return
      setBusy(false)
    })
  }

  return {
    busy,
    notice,
    clearNotice: () => setNotice(null),
    random: () => run('random'),
    reset: () => run('reset'),
  }
}
