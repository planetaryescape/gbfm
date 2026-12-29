import { scrubberTime } from '@gbfm/player'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { GestureResponderEvent } from 'react-native'

type Options = {
  readonly currentTime: number
  readonly duration: number
  readonly onSeek: (seconds: number) => Promise<void>
  readonly onSeekError: (cause: unknown) => void
  readonly onHaptic: () => void
}

type Pointer = {
  readonly nativeEvent: Pick<GestureResponderEvent['nativeEvent'], 'pageX' | 'locationX'>
}

const inset = 7

export function useScrubberGesture(options: Options) {
  const latest = useRef(options)
  const drag = useRef<{ origin: number; width: number; duration: number } | null>(null)
  const width = useRef(0)
  const generation = useRef(0)
  const [preview, setPreview] = useState<{ duration: number; seconds: number } | null>(null)
  const [committed, setCommitted] = useState<{ duration: number; seconds: number } | null>(null)

  useLayoutEffect(() => {
    latest.current = options
  }, [options])

  useLayoutEffect(
    () => () => {
      generation.current++
      drag.current = null
    },
    [],
  )

  useEffect(() => {
    if (committed === null) return undefined
    const timer = setTimeout(() => setCommitted(null), 3000)

    return () => clearTimeout(timer)
  }, [committed])

  const commit = (seconds: number) => {
    const currentGeneration = ++generation.current
    setPreview(null)
    setCommitted({ duration: latest.current.duration, seconds })
    latest.current.onSeek(seconds).catch((cause: unknown) => {
      if (generation.current === currentGeneration) setCommitted(null)
      latest.current.onSeekError(cause)
    })
  }

  const update = (pageX: number) => {
    const active = drag.current

    if (!active || active.duration !== latest.current.duration) return
    setPreview({
      duration: active.duration,
      seconds: scrubberTime(pageX - active.origin, active.width, active.duration),
    })
  }

  const previewSeconds = preview?.duration === options.duration ? preview.seconds : null

  const committedSeconds =
    committed?.duration === options.duration &&
    Math.abs(options.currentTime - committed.seconds) >= 1
      ? committed.seconds
      : null

  const position = previewSeconds ?? committedSeconds ?? options.currentTime

  return {
    position,
    dragging: preview !== null,
    adjustBy: (increment: number) => {
      if (!Number.isFinite(options.duration) || options.duration <= 0) return
      drag.current = null
      commit(Math.max(0, Math.min(options.duration, position + increment)))
      latest.current.onHaptic()
    },
    onLayout: (event: {
      readonly nativeEvent: { readonly layout: { readonly width: number } }
    }) => {
      width.current = Math.max(0, event.nativeEvent.layout.width - inset * 2)
    },
    start: (event: Pointer) => {
      if (width.current <= 0 || !Number.isFinite(options.duration) || options.duration <= 0) return
      generation.current++
      const origin = event.nativeEvent.pageX - event.nativeEvent.locationX + inset
      drag.current = { origin, width: width.current, duration: options.duration }
      setCommitted(null)
      update(event.nativeEvent.pageX)
      latest.current.onHaptic()
    },
    move: (event: Pointer) => update(event.nativeEvent.pageX),
    release: (event: Pointer) => {
      const active = drag.current

      if (!active || active.duration !== latest.current.duration) return

      const seconds = scrubberTime(
        event.nativeEvent.pageX - active.origin,
        active.width,
        latest.current.duration,
      )

      drag.current = null
      commit(seconds)
    },
    cancel: () => {
      drag.current = null
      setPreview(null)
    },
  }
}
