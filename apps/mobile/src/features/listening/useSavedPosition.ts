import { loadPosition } from '@gbfm/player'
import { Effect } from 'effect'
import { useIsFocused } from 'expo-router'
import { useEffect, useState } from 'react'

import { runAppEffect } from '@/runtime'

export const useSavedPosition = (
  mix: { readonly id: string; readonly draft: boolean },
  isCurrent: boolean,
): number => {
  const { id, draft } = mix
  const isFocused = useIsFocused()
  const [saved, setSaved] = useState({ id, position: 0 })

  useEffect(() => {
    if (draft || isCurrent || !isFocused) return undefined
    let active = true

    void runAppEffect(loadPosition(id).pipe(Effect.orElseSucceed(() => null))).then(
      (record) => {
        if (active) setSaved({ id, position: record?.position ?? 0 })
      },
      () => undefined,
    )

    return () => {
      active = false
    }
  }, [draft, id, isCurrent, isFocused])

  return !draft && saved.id === id ? saved.position : 0
}
