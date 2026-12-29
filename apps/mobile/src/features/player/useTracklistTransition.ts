import { useEffect, useState } from 'react'
import { usePanGesture } from 'react-native-gesture-handler'
import { useSharedValue, withSpring } from 'react-native-reanimated'
import { scheduleOnRN } from 'react-native-worklets'

import { usePlayerReducedMotion } from './usePlayerReducedMotion'

const spring = { damping: 30, stiffness: 260, mass: 0.9, overshootClamping: true }

const FLICK_VELOCITY = 500

const PULL_DISTANCE = 280

export function useTracklistTransition(available: boolean) {
  const [wanted, setWanted] = useState(false)
  const open = wanted && available
  const reduced = usePlayerReducedMotion()
  const progress = useSharedValue(0)

  useEffect(() => {
    const target = open ? 1 : 0
    progress.set(reduced ? target : withSpring(target, spring))
  }, [open, progress, reduced])

  const pull = usePanGesture({
    enabled: available,
    maxPointers: 1,
    activeOffsetY: open ? 12 : -12,
    failOffsetY: open ? -12 : 12,
    onUpdate: (event) => {
      'worklet'

      if (reduced) return

      const from = open ? 1 : 0
      progress.set(Math.min(1, Math.max(0, from - event.translationY / PULL_DISTANCE)))
    },
    onDeactivate: (event) => {
      'worklet'

      const travelled = (open ? 1 : 0) - event.translationY / PULL_DISTANCE

      const opens =
        Math.abs(event.velocityY) > FLICK_VELOCITY ? event.velocityY < 0 : travelled > 0.5

      const next = event.canceled ? open : opens
      const target = next ? 1 : 0
      progress.set(reduced ? target : withSpring(target, spring))
      scheduleOnRN(setWanted, next)
    },
  })

  return { open, progress, pull, setOpen: setWanted }
}

export type TracklistTransition = ReturnType<typeof useTracklistTransition>
