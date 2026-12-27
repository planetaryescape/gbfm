import { act, createElement, useLayoutEffect } from 'react'
import { createRoot } from 'test-renderer'
import { expect, test } from 'vitest'

import { useHillScrubberGesture } from './useHillScrubberGesture'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

test('linear dragging previews against the visible rail and seeks once on release, but not on cancellation', async () => {
  const seeks: Array<number> = []
  let gesture: ReturnType<typeof useHillScrubberGesture> | undefined
  const root = createRoot()

  function Harness() {
    const current = useHillScrubberGesture({
      currentTime: 20,
      duration: 100,
      onSeek: async (seconds) => {
        seeks.push(seconds)
      },
      onSeekError: () => {},
      onHaptic: () => {},
    })

    useLayoutEffect(() => {
      gesture = current
    }, [current])

    return createElement('view')
  }

  const control = () => {
    if (!gesture) throw new Error('Scrubber did not mount')

    return gesture
  }

  const pointer = (pageX: number, locationX: number) => ({
    nativeEvent: { pageX, locationX },
  })

  await act(async () => root.render(createElement(Harness)))
  await act(async () => control().onLayout({ nativeEvent: { layout: { width: 214 } } }))
  await act(async () => control().start(pointer(157, 57)))
  expect(control().position).toBe(25)
  await act(async () => control().move(pointer(257, 157)))
  expect(control().position).toBe(75)
  expect(seeks).toEqual([])
  await act(async () => control().release(pointer(257, 157)))
  expect(seeks).toEqual([75])

  await act(async () => control().start(pointer(207, 107)))
  await act(async () => control().cancel())
  expect(control().position).toBe(20)
  expect(seeks).toEqual([75])
  await act(async () => root.unmount())
})

test('unavailable duration cannot seek and accessibility adjustments clamp to the track', async () => {
  const seeks: Array<number> = []
  let gesture: ReturnType<typeof useHillScrubberGesture> | undefined
  const root = createRoot()

  function Harness({ duration }: { readonly duration: number }) {
    const current = useHillScrubberGesture({
      currentTime: 95,
      duration,
      onSeek: async (seconds) => {
        seeks.push(seconds)
      },
      onSeekError: () => {},
      onHaptic: () => {},
    })

    useLayoutEffect(() => {
      gesture = current
    }, [current])

    return createElement('view')
  }

  const control = () => {
    if (!gesture) throw new Error('Scrubber did not mount')

    return gesture
  }

  await act(async () => root.render(createElement(Harness, { duration: 0 })))
  await act(async () => control().onLayout({ nativeEvent: { layout: { width: 214 } } }))
  await act(async () => control().start({ nativeEvent: { pageX: 100, locationX: 100 } }))
  await act(async () => control().release({ nativeEvent: { pageX: 100, locationX: 100 } }))
  await act(async () => control().adjustBy(15))
  expect(seeks).toEqual([])

  await act(async () => root.render(createElement(Harness, { duration: 100 })))
  await act(async () => control().adjustBy(15))
  expect(seeks).toEqual([100])
  await act(async () => root.unmount())
})
