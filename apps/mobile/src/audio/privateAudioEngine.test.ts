import { AudioEngine } from '@gbfm/player'
import { Effect, ManagedRuntime } from 'effect'
import { expect, test } from 'vitest'

import {
  ExpoAudioEngineLayer,
  type ExpoAudioEnginePlayer,
  type PrivateSourceFactory,
} from './expoAudioEngine'

test('private sources cannot reach the native player without a preview transport', async () => {
  let created = false

  const runtime = ManagedRuntime.make(
    ExpoAudioEngineLayer(() => {
      created = true
      throw new Error('Native player must not be created for a private source')
    }, 'native'),
  )

  const status = await runtime.runPromise(
    Effect.gen(function* () {
      const engine = yield* AudioEngine
      yield* engine.replace('https://cdn.example.test/user-content/private/owner/audio/file.mp3', 1)

      return yield* engine.currentStatus
    }),
  )

  await runtime.dispose()
  expect(created).toBe(false)
  expect(status.sourceGeneration).toBeNull()
})

test('a private source uses the private engine and releases it on replacement', async () => {
  const events: Array<string> = []

  const factory: PrivateSourceFactory = (_url, generation) => {
    let current = 0

    return {
      status: () => ({
        sourceGeneration: generation,
        isLoaded: true,
        playing: false,
        didJustFinish: false,
        currentTime: current,
        duration: 30,
        isBuffering: false,
      }),
      play: () => events.push('play'),
      pause: () => events.push('pause'),
      seekTo: async (seconds) => {
        current = seconds
        events.push(`seek:${seconds}`)
      },
      setVolume: (volume, muted) => events.push(`volume:${volume}:${muted}`),
      remove: () => events.push('remove'),
    }
  }

  const runtime = ManagedRuntime.make(
    ExpoAudioEngineLayer(
      () => {
        throw new Error('public player must not receive a private source')
      },
      'native',
      undefined,
      factory,
    ),
  )

  const status = await runtime.runPromise(
    Effect.gen(function* () {
      const engine = yield* AudioEngine
      yield* engine.replace('https://cdn.example.test/user-content/private/owner/audio/file.mp3', 7)
      yield* engine.play
      yield* engine.seekTo(15)
      yield* engine.pause
      const current = yield* engine.currentStatus
      yield* engine.clearSource

      return current
    }),
  )

  await runtime.dispose()
  expect(status.currentTime).toBe(15)
  expect(status.sourceGeneration).toBe(7)
  expect(events).toEqual(['volume:1:false', 'play', 'seek:15', 'pause', 'remove'])
})

test('after private cancellation the engine can load public and new private sources', async () => {
  const events: Array<string> = []

  const publicPlayer: ExpoAudioEnginePlayer = {
    currentStatus: {
      id: 'public',
      currentTime: 0,
      playbackState: 'ready',
      timeControlStatus: 'paused',
      reasonForWaitingToPlay: '',
      mute: false,
      duration: 30,
      playing: false,
      loop: false,
      didJustFinish: false,
      isBuffering: false,
      isLoaded: true,
      playbackRate: 1,
      shouldCorrectPitch: true,
      isLive: false,
      currentOffsetFromLive: null,
      error: null,
    },
    volume: 1,
    muted: false,
    replace: () => {
      events.push('public-replace')
    },
    play: () => {},
    pause: () => {},
    seekTo: async () => {},
    addListener: () => ({ remove: () => {} }),
    clearLockScreenControls: () => {},
    setActiveForLockScreen: () => {},
    remove: () => {
      events.push('public-remove')
    },
  }

  const factory: PrivateSourceFactory = (_url, generation) => ({
    status: () => ({
      sourceGeneration: generation,
      isLoaded: true,
      playing: false,
      didJustFinish: false,
      currentTime: 0,
      duration: 30,
      isBuffering: false,
    }),
    play: () => {},
    pause: () => {},
    seekTo: async () => {},
    setVolume: () => {},
    remove: () => {
      events.push(`private-remove:${generation}`)
    },
  })

  const runtime = ManagedRuntime.make(
    ExpoAudioEngineLayer(() => publicPlayer, 'native', undefined, factory),
  )

  const engine = await runtime.runPromise(AudioEngine)

  await runtime.runPromise(engine.replace('https://cdn.example.test/user-content/private/a.wav', 1))
  await runtime.runPromise(engine.clearSource)
  expect((await runtime.runPromise(engine.currentStatus)).sourceGeneration).toBeNull()
  await runtime.runPromise(engine.replace('https://cdn.example.test/public.wav', 2))
  expect((await runtime.runPromise(engine.currentStatus)).sourceGeneration).toBe(2)
  await runtime.runPromise(engine.replace('https://cdn.example.test/user-content/private/b.wav', 3))
  expect((await runtime.runPromise(engine.currentStatus)).sourceGeneration).toBe(3)
  await runtime.dispose()
  expect(events).toEqual([
    'private-remove:1',
    'public-replace',
    'public-remove',
    'private-remove:3',
  ])
})
