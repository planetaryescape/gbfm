import type { MicroPostNeighboursResponse } from '@gbfm/api/navigation'
import { Effect, Exit } from 'effect'
import { useFocusEffect } from 'expo-router'
import { useCallback, useRef, useState } from 'react'
import { AppState } from 'react-native'

import { loadReaderNavigation } from '@/api/tweetReader'

import { readerConnection } from './useTweetReader'

export function useReaderDiscovery(sessionToken: string | null, slug: string | null) {
  const latest = useRef<(() => void) | null>(null)

  const [result, setResult] = useState<{
    readonly slug: string
    readonly navigation: MicroPostNeighboursResponse | null
  } | null>(null)

  useFocusEffect(
    useCallback(() => {
      let pending: AbortController | null = null

      const refresh = () => {
        pending?.abort()

        if (!slug) return
        const controller = new AbortController()
        pending = controller

        const work = readerConnection(sessionToken).pipe(
          Effect.flatMap((connection) => loadReaderNavigation(connection, slug)),
          Effect.timeout('15 seconds'),
        )

        void Effect.runPromiseExit(work, { signal: controller.signal }).then((exit) => {
          if (controller.signal.aborted) return
          setResult({ slug, navigation: Exit.isSuccess(exit) ? exit.value : null })
        })
      }

      latest.current = refresh
      refresh()

      const listener = AppState.addEventListener('change', (state) => {
        if (state === 'active') refresh()
      })

      return () => {
        latest.current = null
        pending?.abort()
        listener.remove()
      }
    }, [sessionToken, slug]),
  )

  const current = result?.slug === slug ? result : null

  return {
    navigation: current?.navigation ?? null,
    failed: current !== null && current.navigation === null,
    newerUnread: Boolean(current?.navigation?.newerUnread),
    refresh: () => latest.current?.(),
  }
}
