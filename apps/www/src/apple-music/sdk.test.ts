// @vitest-environment happy-dom
import { Effect, Fiber, Result } from 'effect'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { loadMusicKit, type MusicKitApi } from './sdk'

const api: MusicKitApi = {
  configure: async () => {},
  getInstance: () => {
    throw new Error('Loading must not acquire a player')
  },
}

const selector = 'script[src="https://js-cdn.music.apple.com/musickit/v3/musickit.js"]'

const loadingScript = () => {
  const script = document.querySelector(selector)

  if (!script) throw new Error('Expected an acquiring script')

  return script
}

beforeEach(() => vi.useFakeTimers())

afterEach(() => {
  delete window.MusicKit
  document.querySelectorAll(selector).forEach((script) => script.remove())
  vi.clearAllTimers()
  vi.useRealTimers()
})

it('releases the script and timeout after a successful load and reuses a loaded SDK', async () => {
  const pending = Effect.runPromise(loadMusicKit)
  const script = loadingScript()
  window.MusicKit = api
  document.dispatchEvent(new Event('musickitloaded'))
  expect(await pending).toBe(api)
  expect(script.isConnected).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
  expect(await Effect.runPromise(loadMusicKit)).toBe(api)
  expect(document.querySelector(selector)).toBeNull()
})

it('cleans up a failed load before retrying', async () => {
  const pending = Effect.runPromise(Effect.result(loadMusicKit))
  const script = loadingScript()
  script.dispatchEvent(new Event('error'))
  expect(Result.isFailure(await pending)).toBe(true)
  expect(script.isConnected).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
  const retry = Effect.runPromise(loadMusicKit)
  const next = loadingScript()
  expect(next).not.toBe(script)
  window.MusicKit = api
  document.dispatchEvent(new Event('musickitloaded'))
  expect(await retry).toBe(api)
  expect(document.querySelector(selector)).toBeNull()
})

it('releases an interrupted load', async () => {
  const fiber = Effect.runFork(loadMusicKit)
  const script = loadingScript()
  await Effect.runPromise(Fiber.interrupt(fiber))
  expect(script.isConnected).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})

it('releases a timed-out load', async () => {
  const pending = Effect.runPromise(Effect.result(loadMusicKit))
  const script = loadingScript()
  vi.advanceTimersByTime(20_000)
  expect(Result.isFailure(await pending)).toBe(true)
  expect(script.isConnected).toBe(false)
  expect(vi.getTimerCount()).toBe(0)
})
