import { Redacted } from 'effect'
import { expect, test } from 'vitest'

import { createPrivateEngineSource } from './privatePreviewEngine'
import {
  PrivatePreviewCloseFailed,
  type PrivatePreviewNative,
  type PrivatePreviewStatus,
} from './privatePreviewNative'

const nativeStatus = (currentTime = 0): PrivatePreviewStatus => ({
  generation: 'native-generation',
  isLoaded: true,
  playing: false,
  didJustFinish: false,
  currentTime,
  duration: 30,
  isBuffering: false,
  error: null,
})

test('bridges only current private status and cancels its session on removal', async () => {
  let listener: ((status: PrivatePreviewStatus) => void) | null = null
  let prepared: (() => void) | undefined
  let cleared: (() => void) | undefined

  const preparedSignal = new Promise<void>((resolve) => {
    prepared = resolve
  })

  const clearedSignal = new Promise<void>((resolve) => {
    cleared = resolve
  })

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: (_event, callback) => {
      listener = callback

      return {
        remove: () => {
          listener = null
        },
      }
    },
    begin: async () => 'native-generation',
    grant: async () =>
      JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: Date.now() + 300_000,
      }),
    install: async () => {},
    prepare: async () => {
      prepared?.()
    },
    play: async () => {},
    pause: async () => {},
    seek: async (_generation, seconds) => nativeStatus(seconds),
    volume: async () => {},
    clear: async () => {
      cleared?.()
    },
  }

  const received: Array<number> = []

  const source = createPrivateEngineSource(
    native,
    {
      apiUrl: 'https://api.example.test',
      mediaUrl: 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3',
      origin: 'https://goosebumps.fm',
      token: Redacted.make('fixture-token'),
    },
    9,
    (status) => received.push(status.currentTime),
    () => {
      throw new Error('unexpected failure')
    },
  )

  await preparedSignal

  const update: PrivatePreviewStatus = {
    generation: 'native-generation',
    isLoaded: true,
    playing: true,
    didJustFinish: false,
    currentTime: 15,
    duration: 30,
    isBuffering: false,
    error: null,
  }

  const deliver = (status: PrivatePreviewStatus) => {
    if (listener) listener(status)
  }

  deliver({ ...update, generation: 'stale-generation' })
  deliver(update)
  expect(received).toEqual([15])
  expect(source.status().sourceGeneration).toBe(9)
  source.remove()
  await clearedSignal
  deliver(update)
  expect(received).toEqual([15])
})

test('paused seek updates the cached position before returning', async () => {
  let prepared: (() => void) | undefined

  const ready = new Promise<void>((resolve) => {
    prepared = resolve
  })

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: () => ({ remove: () => {} }),
    begin: async () => 'native-generation',
    grant: async () =>
      JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: Date.now() + 300_000,
      }),
    install: async () => {},
    prepare: async () => {},
    play: async () => {},
    pause: async () => {},
    seek: async (_generation, seconds) => nativeStatus(seconds),
    volume: async () => prepared?.(),
    clear: async () => {},
  }

  const source = createPrivateEngineSource(
    native,
    {
      apiUrl: 'https://api.example.test',
      mediaUrl: 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3',
      origin: 'https://goosebumps.fm',
      token: Redacted.make('fixture-token'),
    },
    9,
    () => {},
    () => {},
  )

  await ready
  await source.seekTo(15)
  expect(source.status().currentTime).toBe(15)
  source.remove()
})

test('a native clear rejection is reported exactly once after removal', async () => {
  let prepared: (() => void) | undefined
  let reported: (() => void) | undefined

  const ready = new Promise<void>((resolve) => {
    prepared = resolve
  })

  const failure = new Promise<void>((resolve) => {
    reported = resolve
  })

  let clears = 0
  let failures = 0

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: () => ({ remove: () => {} }),
    begin: async () => 'native-generation',
    grant: async () =>
      JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: Date.now() + 300_000,
      }),
    install: async () => {},
    prepare: async () => {},
    play: async () => {},
    pause: async () => {},
    seek: async () => nativeStatus(),
    volume: async () => prepared?.(),
    clear: async () => {
      clears++
      throw new Error('fixture clear failure')
    },
  }

  const source = createPrivateEngineSource(
    native,
    {
      apiUrl: 'https://api.example.test',
      mediaUrl: 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3',
      origin: 'https://goosebumps.fm',
      token: Redacted.make('fixture-token'),
    },
    9,
    () => {},
    (error) => {
      expect(error).toBeInstanceOf(PrivatePreviewCloseFailed)
      failures++
      reported?.()
    },
  )

  await ready
  source.remove()
  source.remove()
  await failure
  expect(clears).toBe(1)
  expect(failures).toBe(1)
})

test('playback failure and a failed cleanup produce one visible failure', async () => {
  let reported: (() => void) | undefined

  const failure = new Promise<void>((resolve) => {
    reported = resolve
  })

  let clears = 0
  let failures = 0

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: () => ({ remove: () => {} }),
    begin: async () => 'native-generation',
    grant: async () => {
      throw new Error('fixture denial')
    },
    install: async () => {},
    prepare: async () => {},
    play: async () => {},
    pause: async () => {},
    seek: async () => nativeStatus(),
    volume: async () => {},
    clear: async () => {
      clears++
      throw new Error('fixture clear failure')
    },
  }

  const source = createPrivateEngineSource(
    native,
    {
      apiUrl: 'https://api.example.test',
      mediaUrl: 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3',
      origin: 'https://goosebumps.fm',
      token: Redacted.make('fixture-token'),
    },
    9,
    () => {},
    () => {
      failures++
      reported?.()
    },
  )

  await failure
  source.remove()
  expect(clears).toBe(1)
  expect(failures).toBe(1)
})

test('a delayed seek result cannot update a removed source', async () => {
  let prepared: (() => void) | undefined
  let releaseSeek: ((status: PrivatePreviewStatus) => void) | undefined
  let seekStarted: (() => void) | undefined

  const ready = new Promise<void>((resolve) => {
    prepared = resolve
  })

  const started = new Promise<void>((resolve) => {
    seekStarted = resolve
  })

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: () => ({ remove: () => {} }),
    begin: async () => 'native-generation',
    grant: async () =>
      JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: Date.now() + 300_000,
      }),
    install: async () => {},
    prepare: async () => {},
    play: async () => {},
    pause: async () => {},
    seek: async () => {
      seekStarted?.()

      return new Promise((resolve) => {
        releaseSeek = resolve
      })
    },
    volume: async () => prepared?.(),
    clear: async () => {},
  }

  const updates: Array<number> = []

  const source = createPrivateEngineSource(
    native,
    {
      apiUrl: 'https://api.example.test',
      mediaUrl: 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3',
      origin: 'https://goosebumps.fm',
      token: Redacted.make('fixture-token'),
    },
    9,
    (value) => updates.push(value.currentTime),
    () => {},
  )

  await ready
  const seeking = source.seekTo(15)
  await started
  source.remove()
  releaseSeek?.(nativeStatus(15))
  await seeking
  expect(updates).toEqual([])
})
