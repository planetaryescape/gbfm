import { useAtomValue } from '@effect/atom-react'
import { noJourneys } from '@gbfm/observability/callbacks'
import {
  AudioEngine,
  makeAudioPlayback,
  type PlayReporter,
  type PlayerStorage,
  type AudioPlaybackController,
  type PlaybackSnapshot,
  type QueueTrackType,
} from '@gbfm/player'
import { Effect, Exit, Layer, ManagedRuntime, Redacted, Semaphore } from 'effect'
import { createAudioPlayer } from 'expo-audio'
import {
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Alert, Platform } from 'react-native'

import { ExpoAudioEngineLayer } from '@/audio/expoAudioEngine'
import { pauseExternalAudio } from '@/audio/pauseExternalAudio'
import { PlayReporterLive } from '@/audio/playTracker'
import { isPrivateAudio } from '@/audio/privateAudio'
import {
  canStartPrivatePreview,
  privatePreviewOrigin,
  privatePreviewScopeChanged,
  type PrivatePreviewOwner,
} from '@/audio/privatePreviewAccess'
import { createPrivateEngineSource, type PrivateEngineSource } from '@/audio/privatePreviewEngine'
import { privatePreviewNative } from '@/audio/privatePreviewModule'
import { PrivatePreviewCloseFailed } from '@/audio/privatePreviewNative'
import { removeFailedPrivateTrack, removeStalePrivateTracks } from '@/audio/privateQueueScope'
import { playerStorageWithoutDrafts } from '@/audio/queueStorage'
import { isPrivateTrack, toQueueTrack, type PlayableAudio as Track } from '@/audio/queueTrack'
import { clearUpNext as clearUpNextTracks } from '@/audio/upNext'
import { env } from '@/env'
import { useJourneys } from '@/observability/context'
import { audioModeAtom } from '@/store/atoms/audio-mode'
import { useAuthIdentity, useAuthStore } from '@/store/auth'

type QueueNotice = {
  readonly id: number
  readonly message: string
  readonly identity: string | null
  readonly owner: PrivatePreviewOwner | null
}

type NowPlayingContextValue = {
  readonly track: QueueTrackType | null
  readonly isPrivate: boolean
  readonly isPlaying: boolean
  readonly isLoaded: boolean
  readonly isBuffering: boolean
  readonly currentTime: number
  readonly duration: number
  readonly queue: PlaybackSnapshot['queue']
  readonly queueNotice: QueueNotice | null
  readonly loadAndPlay: (track: Track, startAt?: number) => void
  readonly enqueue: (track: Track) => void
  readonly enqueueAll: (tracks: ReadonlyArray<Track>) => void
  readonly playAll: (tracks: ReadonlyArray<Track>) => void
  readonly removeFromQueue: (index: number) => void
  readonly reorderQueue: (from: number, to: number) => void
  readonly skipTo: (index: number) => void
  readonly skipNext: () => void
  readonly skipPrevious: () => void
  readonly togglePlayback: () => void
  readonly pauseForExternalAudio: () => Promise<boolean>
  readonly seekTo: (seconds: number) => Promise<void>
  readonly clearQueue: () => void
  readonly clearUpNext: () => void
}

const NowPlayingContext = createContext<NowPlayingContextValue | null>(null)

const initialSnapshot: PlaybackSnapshot = {
  queue: { tracks: [], currentIndex: -1, current: null },
  transport: {
    isInitialized: false,
    isLoaded: false,
    isPlaying: false,
    isBuffering: false,
    currentTime: 0,
    duration: 0,
  },
  volume: { volume: 100, isMuted: false },
}

const showPrivateAudioUnavailable = () =>
  Alert.alert('Private audio unavailable', 'Check your access and connection, then try again.')

export function NowPlayingProvider({ children }: PropsWithChildren) {
  const journeys = useJourneys()
  const identity = useAuthIdentity()
  const sessionToken = useAuthStore((session) => session.sessionToken)

  const nativePreview = useMemo(() => (Platform.OS === 'ios' ? privatePreviewNative() : null), [])

  const previewOrigin = privatePreviewOrigin(
    env.EXPO_PUBLIC_API_URL,
    env.EXPO_PUBLIC_MEDIA_PREVIEW_ORIGIN,
  )

  const previewAllowed = canStartPrivatePreview(
    identity,
    sessionToken,
    previewOrigin,
    nativePreview !== null,
  )

  useAtomValue(audioModeAtom)

  const [snapshot, setSnapshot] = useState<PlaybackSnapshot>(initialSnapshot)
  const [queueNotice, setQueueNotice] = useState<QueueNotice | null>(null)

  const runtimeRef = useRef<ManagedRuntime.ManagedRuntime<
    AudioEngine | PlayerStorage | PlayReporter,
    never
  > | null>(null)

  const playbackRef = useRef<AudioPlaybackController | null>(null)
  const privateIds = useRef(new Set<string>())
  const privateOwnersRef = useRef(new Map<string, PrivatePreviewOwner>())

  const [privateOwners, setPrivateOwners] = useState<ReadonlyMap<string, PrivatePreviewOwner>>(
    () => new Map(),
  )

  const cleanupGeneration = useRef(0)
  const privateQueueLock = useRef(Semaphore.makeUnsafe(1))
  const currentAuth = useRef({ identity, sessionToken })

  const privateSource = useRef<{
    readonly identity: string
    readonly token: Redacted.Redacted
    readonly source: PrivateEngineSource
  } | null>(null)

  useLayoutEffect(() => {
    currentAuth.current = { identity, sessionToken }
  }, [identity, sessionToken])

  const runPlayback = useCallback(
    (operation: (playback: AudioPlaybackController) => Effect.Effect<void>) => {
      const playback = playbackRef.current
      const runtime = runtimeRef.current

      if (!playback || !runtime) return
      runtime.runFork(operation(playback))
    },
    [],
  )

  useEffect(() => {
    const runtime = ManagedRuntime.make(
      Layer.mergeAll(
        ExpoAudioEngineLayer(
          () => createAudioPlayer(null, { updateInterval: 500, keepAudioSessionActive: true }),
          Platform.OS === 'web' ? 'web' : 'native',
          Platform.OS === 'web' ? noJourneys : journeys,
          (url, generation, onStatus, onFailure) => {
            const auth = currentAuth.current

            if (
              !nativePreview ||
              !previewOrigin ||
              !auth.identity ||
              auth.identity === 'anonymous' ||
              !auth.sessionToken
            )
              return null

            const source = createPrivateEngineSource(
              nativePreview,
              {
                apiUrl: env.EXPO_PUBLIC_API_URL,
                mediaUrl: url,
                origin: previewOrigin,
                token: Redacted.make(auth.sessionToken),
              },
              generation,
              onStatus,
              (error) => {
                onFailure()
                const current = currentAuth.current

                if (privateSource.current?.source === source)
                  runPlayback((playback) =>
                    removeFailedPrivateTrack(
                      playback,
                      url,
                      () => privateSource.current?.source === source,
                    ).pipe((effect) => privateQueueLock.current.withPermit(effect)),
                  )

                if (
                  error instanceof PrivatePreviewCloseFailed ||
                  (current.identity === auth.identity && current.sessionToken === auth.sessionToken)
                )
                  showPrivateAudioUnavailable()
              },
            )

            privateSource.current = {
              identity: auth.identity,
              token: Redacted.make(auth.sessionToken),
              source,
            }

            return {
              ...source,
              remove: () => {
                if (privateSource.current?.source === source) privateSource.current = null
                source.remove()
              },
            }
          },
        ),
        PlayReporterLive,
      ).pipe(Layer.provideMerge(playerStorageWithoutDrafts(privateIds.current))),
    )

    runtimeRef.current = runtime

    runtime.runFork(
      Effect.gen(function* () {
        const playback = yield* makeAudioPlayback(runtime)
        playbackRef.current = playback
        const unsubscribe = playback.subscribeSnapshot(setSnapshot)
        yield* Effect.addFinalizer(() => Effect.sync(unsubscribe))

        return yield* Effect.never
      }).pipe(Effect.withSpan('NowPlaying.observePlayback'), Effect.scoped),
    )

    return () => {
      playbackRef.current = null
      runtimeRef.current = null
      void runtime.dispose()
    }
  }, [journeys, nativePreview, previewOrigin, runPlayback])

  useLayoutEffect(() => {
    const source = privateSource.current

    if (
      !source ||
      !privatePreviewScopeChanged(
        { identity: source.identity, token: source.token },
        identity,
        sessionToken,
      )
    )
      return
    const runtime = runtimeRef.current

    if (runtime) runtime.runSync(Effect.flatMap(AudioEngine, (engine) => engine.clearSource))
  }, [identity, sessionToken])

  useEffect(() => {
    const cleanup = cleanupGeneration
    const generation = ++cleanup.current

    if (privateOwners.size === 0) return undefined
    runPlayback((playback) =>
      removeStalePrivateTracks(
        playback,
        privateOwnersRef.current,
        identity,
        sessionToken,
        () =>
          currentAuth.current.identity === identity &&
          currentAuth.current.sessionToken === sessionToken &&
          cleanup.current === generation,
      ).pipe((effect) => privateQueueLock.current.withPermit(effect)),
    )

    return () => {
      cleanup.current++
    }
  }, [identity, privateOwners, runPlayback, sessionToken])

  const queueTrack = useCallback(
    (track: Track) => {
      if (isPrivateTrack(track)) {
        privateIds.current.add(track.id)
        privateOwnersRef.current.set(track.id, {
          identity,
          token: sessionToken ? Redacted.make(sessionToken) : null,
        })
        setPrivateOwners(new Map(privateOwnersRef.current))
      }

      return toQueueTrack(track)
    },
    [identity, sessionToken],
  )

  const runTrackPlayback = useCallback(
    (
      tracks: ReadonlyArray<Track>,
      operation: (playback: AudioPlaybackController) => Effect.Effect<void>,
    ) => {
      const needsScope = tracks.some((track) => isPrivateTrack(track))

      const owner: PrivatePreviewOwner = {
        identity,
        token: sessionToken ? Redacted.make(sessionToken) : null,
      }

      runPlayback((playback) => {
        const action = Effect.gen(function* () {
          const current = currentAuth.current

          if (
            needsScope &&
            privatePreviewScopeChanged(owner, current.identity, current.sessionToken)
          )
            return

          if (needsScope) {
            yield* removeStalePrivateTracks(
              playback,
              privateOwnersRef.current,
              owner.identity,
              owner.token ? Redacted.value(owner.token) : null,
              () =>
                !privatePreviewScopeChanged(
                  owner,
                  currentAuth.current.identity,
                  currentAuth.current.sessionToken,
                ),
            )
          }

          if (
            needsScope &&
            privatePreviewScopeChanged(
              owner,
              currentAuth.current.identity,
              currentAuth.current.sessionToken,
            )
          )
            return
          yield* operation(playback)
        }).pipe(Effect.withSpan('NowPlaying.runTrackPlayback'))

        return needsScope ? privateQueueLock.current.withPermit(action) : action
      })
    },
    [identity, runPlayback, sessionToken],
  )

  const loadAndPlay = useCallback(
    (nextTrack: Track, startAt?: number) => {
      if (isPrivateAudio(nextTrack.url) && !previewAllowed) {
        showPrivateAudioUnavailable()

        return
      }

      runTrackPlayback([nextTrack], (playback) =>
        startAt === undefined
          ? playback.playTrack(queueTrack(nextTrack))
          : playback.playTrackAt(queueTrack(nextTrack), startAt),
      )
    },
    [previewAllowed, queueTrack, runTrackPlayback],
  )

  const enqueue = useCallback(
    (track: Track) => {
      if (isPrivateAudio(track.url) && !previewAllowed) {
        showPrivateAudioUnavailable()

        return
      }

      runTrackPlayback([track], (playback) => playback.enqueue(queueTrack(track)))
      setQueueNotice({
        id: Date.now(),
        message: `Queued: ${track.title}`,
        identity,
        owner: isPrivateTrack(track)
          ? { identity, token: sessionToken ? Redacted.make(sessionToken) : null }
          : null,
      })
    },
    [identity, previewAllowed, queueTrack, runTrackPlayback, sessionToken],
  )

  const enqueueAll = useCallback(
    (tracks: ReadonlyArray<Track>) => {
      if (tracks.length === 0) return

      if (!previewAllowed && tracks.some((track) => isPrivateAudio(track.url))) {
        showPrivateAudioUnavailable()

        return
      }

      runTrackPlayback(tracks, (playback) => playback.enqueueAll(tracks.map(queueTrack)))
      const [first] = tracks

      const message =
        tracks.length === 1 && first ? `Queued: ${first.title}` : `Queued ${tracks.length} tracks`

      setQueueNotice({
        id: Date.now(),
        message,
        identity,
        owner: tracks.some((track) => isPrivateTrack(track))
          ? { identity, token: sessionToken ? Redacted.make(sessionToken) : null }
          : null,
      })
    },
    [identity, previewAllowed, queueTrack, runTrackPlayback, sessionToken],
  )

  const playAll = useCallback(
    (tracks: ReadonlyArray<Track>) => {
      if (tracks.length === 0) return

      if (!previewAllowed && tracks.some((track) => isPrivateAudio(track.url))) {
        showPrivateAudioUnavailable()

        return
      }

      runTrackPlayback(tracks, (playback) => playback.playAll(tracks.map(queueTrack)))
    },
    [previewAllowed, queueTrack, runTrackPlayback],
  )

  const removeFromQueue = useCallback(
    (index: number) => {
      runPlayback((playback) => playback.removeFromQueue(index))
    },
    [runPlayback],
  )

  const reorderQueue = useCallback(
    (from: number, to: number) => {
      runPlayback((playback) => playback.reorderQueue(from, to))
    },
    [runPlayback],
  )

  const skipTo = useCallback(
    (index: number) => {
      runPlayback((playback) => playback.playFromQueue(index))
    },
    [runPlayback],
  )

  const skipNext = useCallback(() => {
    runPlayback((playback) => playback.playNext)
  }, [runPlayback])

  const skipPrevious = useCallback(() => {
    if (snapshot.queue.currentIndex === 0) {
      runPlayback((playback) => playback.seekTo(0))

      return
    }

    runPlayback((playback) => playback.playPrevious)
  }, [runPlayback, snapshot.queue.currentIndex])

  const togglePlayback = useCallback(() => {
    runPlayback((playback) => playback.togglePlayPause)
  }, [runPlayback])

  const pauseForExternalAudio = useCallback(
    () =>
      pauseExternalAudio(
        () => playbackRef.current,
        async (playback) => {
          const runtime = runtimeRef.current

          if (!runtime) return false
          const result = await runtime.runPromiseExit(playback.pause)

          return Exit.isSuccess(result)
        },
      ),
    [],
  )

  const seekTo = useCallback(async (seconds: number) => {
    const playback = playbackRef.current
    const runtime = runtimeRef.current

    if (!playback || !runtime) return
    await runtime.runPromise(playback.seekTo(seconds))
  }, [])

  const clearQueue = useCallback(() => {
    runPlayback((playback) => playback.clearQueue)
  }, [runPlayback])

  const clearUpNext = useCallback(() => {
    runPlayback(clearUpNextTracks)
  }, [runPlayback])

  const value = useMemo<NowPlayingContextValue>(() => {
    const hidden = snapshot.queue.tracks.some((track) => {
      const owner = privateOwners.get(track.id)

      return owner !== undefined && privatePreviewScopeChanged(owner, identity, sessionToken)
    })

    const visible = hidden ? initialSnapshot : snapshot

    return {
      track: visible.queue.current,
      isPrivate: visible.queue.current !== null && privateOwners.has(visible.queue.current.id),
      isPlaying: visible.transport.isPlaying,
      isLoaded: visible.transport.isLoaded,
      isBuffering: visible.transport.isBuffering,
      currentTime: visible.transport.currentTime,
      duration: visible.transport.duration,
      queue: visible.queue,
      queueNotice:
        queueNotice &&
        queueNotice.identity === identity &&
        (!queueNotice.owner ||
          !privatePreviewScopeChanged(queueNotice.owner, identity, sessionToken))
          ? queueNotice
          : null,
      loadAndPlay,
      enqueue,
      enqueueAll,
      playAll,
      removeFromQueue,
      reorderQueue,
      skipTo,
      skipNext,
      skipPrevious,
      togglePlayback,
      pauseForExternalAudio,
      seekTo,
      clearQueue,
      clearUpNext,
    }
  }, [
    snapshot,
    identity,
    sessionToken,
    privateOwners,
    queueNotice,
    loadAndPlay,
    enqueue,
    enqueueAll,
    playAll,
    removeFromQueue,
    reorderQueue,
    skipTo,
    skipNext,
    skipPrevious,
    togglePlayback,
    pauseForExternalAudio,
    seekTo,
    clearQueue,
    clearUpNext,
  ])

  return <NowPlayingContext value={value}>{children}</NowPlayingContext>
}

export function useNowPlaying() {
  const context = useContext(NowPlayingContext)

  if (!context) throw new Error('useNowPlaying must be used within a NowPlayingProvider')

  return context
}
