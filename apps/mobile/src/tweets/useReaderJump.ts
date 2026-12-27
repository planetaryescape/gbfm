import { Effect } from 'effect'
import { useFocusEffect } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'

import { readerAction } from './readerAction'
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
  const lifetime = useMemo<{ active: boolean; pending: AbortController | null }>(
    () => ({ active: false, pending: null }),
    [current, sessionToken],
  )

  useFocusEffect(
    useCallback(() => {
      lifetime.active = true

      return () => {
        lifetime.active = false
        lifetime.pending?.abort()
        lifetime.pending = null
        setBusy(false)
      }
    }, [lifetime]),
  )

  const run = (kind: 'random' | 'reset') => {
    if (!current || !lifetime.active || lifetime.pending) return
    const controller = new AbortController()
    lifetime.pending = controller
    setBusy(true)
    setNotice(null)

    const work = readerAction(readerConnection(sessionToken), {
      kind,
      current,
      request: 0,
      controller,
      acceptsResult: (_, owner) => lifetime.active && !owner.signal.aborted,
      dispatch: (event) => {
        if (ReaderEvent.$is('Notice')(event)) setNotice(event.message)
      },
      go,
    })

    void Effect.runPromiseExit(work, { signal: controller.signal }).then(() => {
      if (!lifetime.active || lifetime.pending !== controller) return
      lifetime.pending = null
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
