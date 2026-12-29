import {
  AudioEngine,
  makeAudioPlayback,
  PlayerStorageInMemory,
  PlayReporterNoop,
  type QueueTrackType,
} from '@gbfm/player'
import { Deferred, Effect, Layer, ManagedRuntime, Redacted } from 'effect'
import { expect, test } from 'vitest'

import { ExpoAudioEngineLayer } from './expoAudioEngine'
import { createPrivateEngineSource } from './privatePreviewEngine'
import type { PrivatePreviewNative, PrivatePreviewStatus } from './privatePreviewNative'
import { removeFailedPrivateTrack } from './privateQueueScope'

type NativeListenerState = { listener: ((value: PrivatePreviewStatus) => void) | null }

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

test('a failed private grant can retry the same draft through the playback queue', async () => {
  const failed = Deferred.makeUnsafe<void>()
  const played = Deferred.makeUnsafe<void>()
  let attempts = 0
  const state: NativeListenerState = { listener: null }

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: (_event, listener) => {
      state.listener = listener

      return {
        remove: () => {
          state.listener = null
        },
      }
    },
    begin: async () => `generation-${++attempts}`,
    grant: async () => {
      if (attempts === 1) throw new Error('temporary grant failure')

      return JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: Date.now() + 300_000,
      })
    },
    install: async () => {},
    prepare: async (generation) => {
      state.listener?.({ ...nativeStatus(), generation })
    },
    play: async (generation) => {
      state.listener?.({ ...nativeStatus(), generation, playing: true })
      Effect.runSync(Deferred.succeed(played, undefined))
    },
    pause: async () => {},
    seek: async () => nativeStatus(),
    volume: async () => {},
    clear: async () => {},
  }

  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      PlayerStorageInMemory,
      PlayReporterNoop,
      ExpoAudioEngineLayer(
        () => {
          throw new Error('public player received private audio')
        },
        'native',
        undefined,
        (url, generation, onStatus, onFailure) =>
          createPrivateEngineSource(
            native,
            {
              apiUrl: 'https://api.example.test',
              mediaUrl: url,
              origin: 'https://goosebumps.fm',
              token: Redacted.make('fixture-token'),
            },
            generation,
            onStatus,
            () => {
              onFailure()
              Effect.runSync(Deferred.succeed(failed, undefined))
            },
          ),
      ),
    ),
  )

  const draft: QueueTrackType = {
    id: 'draft',
    title: 'Draft',
    slug: 'draft',
    thumbnailUrl: null,
    type: 'mix',
    url: 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3',
  }

  try {
    await runtime.runPromise(
      Effect.gen(function* () {
        const playback = yield* makeAudioPlayback(runtime)
        yield* Effect.yieldNow
        yield* playback.playTrack(draft)
        yield* Deferred.await(failed)
        yield* removeFailedPrivateTrack(playback, draft.url, () => true)
        expect(playback.getSnapshot().queue.current).toBeNull()
        yield* playback.playTrack(draft)
        yield* Deferred.await(played)
        expect(attempts).toBe(2)
        expect(playback.getSnapshot().queue.current?.id).toBe(draft.id)
        const engine = yield* AudioEngine
        expect(yield* engine.currentStatus).toMatchObject({ isLoaded: true, playing: true })
      }).pipe(Effect.scoped),
    )
  } finally {
    await runtime.dispose()
  }
})

test('private engine authorizes before playback, seeks, and cancels on source clear', async () => {
  const events: Array<string> = []
  const state: NativeListenerState = { listener: null }
  let releasePlay: (() => void) | undefined
  let releaseClear: (() => void) | undefined

  const played = new Promise<void>((resolve) => {
    releasePlay = resolve
  })

  const cleared = new Promise<void>((resolve) => {
    releaseClear = resolve
  })

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: (_event, listener) => {
      state.listener = listener

      return {
        remove: () => {
          state.listener = null
        },
      }
    },
    begin: async () => {
      events.push('begin')

      return 'native-generation'
    },
    grant: async () => {
      events.push('grant')

      return JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: Date.now() + 300_000,
      })
    },
    install: async () => {
      events.push('install')
    },
    prepare: async () => {
      events.push('prepare')
    },
    play: async () => {
      events.push('play')
      releasePlay?.()
    },
    pause: async () => {},
    seek: async (_generation, seconds) => {
      events.push(`seek:${seconds}`)

      return nativeStatus(seconds)
    },
    volume: async () => {},
    clear: async () => {
      events.push('clear')
      releaseClear?.()
    },
  }

  const runtime = ManagedRuntime.make(
    ExpoAudioEngineLayer(
      () => {
        throw new Error('public player received private audio')
      },
      'native',
      undefined,
      (url, generation, onStatus, onFailure) =>
        createPrivateEngineSource(
          native,
          {
            apiUrl: 'https://api.example.test',
            mediaUrl: url,
            origin: 'https://goosebumps.fm',
            token: Redacted.make('fixture-token'),
          },
          generation,
          onStatus,
          onFailure,
        ),
    ),
  )

  const engine = await runtime.runPromise(AudioEngine)
  await runtime.runPromise(
    engine.replace('https://cdn.example.test/user-content/private/owner/audio/silent.mp3', 5),
  )
  await runtime.runPromise(engine.play)
  await played
  state.listener?.({
    generation: 'native-generation',
    isLoaded: true,
    playing: true,
    didJustFinish: false,
    currentTime: 10,
    duration: 30,
    isBuffering: false,
    error: null,
  })
  expect((await runtime.runPromise(engine.currentStatus)).currentTime).toBe(10)
  await runtime.runPromise(engine.seekTo(15))
  await runtime.runPromise(engine.clearSource)
  await cleared
  expect(events).toEqual(['begin', 'grant', 'install', 'prepare', 'play', 'seek:15', 'clear'])
  await runtime.dispose()
})

test('a denied grant never prepares or plays private audio', async () => {
  const events: Array<string> = []
  let releaseFailure: (() => void) | undefined

  const failed = new Promise<void>((resolve) => {
    releaseFailure = resolve
  })

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: () => ({ remove: () => {} }),
    begin: async () => 'native-generation',
    grant: async () => {
      events.push('denied')
      throw new Error('denied')
    },
    install: async () => {
      events.push('install')
    },
    prepare: async () => {
      events.push('prepare')
    },
    play: async () => {
      events.push('play')
    },
    pause: async () => {},
    seek: async () => nativeStatus(),
    volume: async () => {},
    clear: async () => {
      events.push('clear')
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
    5,
    () => {},
    () => releaseFailure?.(),
  )

  source.play()
  await failed
  expect(events).toEqual(['denied', 'clear'])
  source.remove()
})

test('clearing a private engine during sign-out cancels a pending grant', async () => {
  const events: Array<string> = []
  let releaseGrant: ((response: string) => void) | undefined
  let releaseStarted: (() => void) | undefined
  let releaseClear: (() => void) | undefined

  const started = new Promise<void>((resolve) => {
    releaseStarted = resolve
  })

  const cleared = new Promise<void>((resolve) => {
    releaseClear = resolve
  })

  const native: PrivatePreviewNative = {
    coordinatedSessionVersion: 1,
    addListener: () => ({ remove: () => {} }),
    begin: async () => 'native-generation',
    grant: async () => {
      releaseStarted?.()

      return new Promise<string>((resolve) => {
        releaseGrant = resolve
      })
    },
    install: async () => {
      events.push('install')
    },
    prepare: async () => {
      events.push('prepare')
    },
    play: async () => {
      events.push('play')
    },
    pause: async () => {},
    seek: async () => nativeStatus(),
    volume: async () => {},
    clear: async () => {
      events.push('clear')
      releaseClear?.()
    },
  }

  const runtime = ManagedRuntime.make(
    ExpoAudioEngineLayer(
      () => {
        throw new Error('public player received private audio')
      },
      'native',
      undefined,
      (url, generation, onStatus, onFailure) =>
        createPrivateEngineSource(
          native,
          {
            apiUrl: 'https://api.example.test',
            mediaUrl: url,
            origin: 'https://goosebumps.fm',
            token: Redacted.make('fixture-token'),
          },
          generation,
          onStatus,
          onFailure,
        ),
    ),
  )

  const engine = await runtime.runPromise(AudioEngine)
  await runtime.runPromise(
    engine.replace('https://cdn.example.test/user-content/private/owner/audio/silent.mp3', 5),
  )
  await runtime.runPromise(engine.play)
  await started
  await runtime.runPromise(engine.clearSource)
  await cleared
  releaseGrant?.(
    JSON.stringify({
      sessionUrl: 'https://cdn.example.test/preview-session',
      grant: 'fixture-grant',
      expiresAt: Date.now() + 300_000,
    }),
  )
  await runtime.dispose()
  expect(events).toEqual(['clear'])
})
