import { noJourneys, type JourneyObserver } from '@gbfm/observability/callbacks'
import { playbackJourney } from '@gbfm/observability/playback'
import {
  AudioEngine,
  PlaybackRejected,
  type EngineStatus,
  type NowPlayingMetadata,
  type PlaybackCommandHandlers,
} from '@gbfm/player'
import { Effect, Layer, Queue, Stream } from 'effect'
import type { AudioMetadata, AudioPlayer, AudioStatus } from 'expo-audio'

import { subscribeToPlaybackStatus } from './audioPlayerAdapter'
import { isPrivateAudio } from './privateAudio'
import type { PrivateEngineSource } from './privatePreviewEngine'

export type PrivateSourceFactory = (
  url: string,
  generation: number,
  onStatus: (status: EngineStatus) => void,
  onFailure: () => void,
) => PrivateEngineSource | null

const toEngineStatus = (status: AudioStatus, sourceGeneration: number | null): EngineStatus => ({
  sourceGeneration,
  isLoaded: status.isLoaded,
  playing: status.playing,
  didJustFinish: status.didJustFinish,
  currentTime: status.currentTime,
  duration: status.duration,
  isBuffering: status.isBuffering,
})

export type ExpoAudioEnginePlayer = Pick<
  AudioPlayer,
  | 'replace'
  | 'play'
  | 'pause'
  | 'seekTo'
  | 'currentStatus'
  | 'volume'
  | 'muted'
  | 'addListener'
  | 'clearLockScreenControls'
  | 'setActiveForLockScreen'
  | 'remove'
>

const makeExpoAudioEngine = Effect.fn('ExpoAudioEngine.make')(
  (
    createPlayer: () => ExpoAudioEnginePlayer,
    platform: 'native' | 'web',
    journeys: JourneyObserver,
    createPrivateSource: PrivateSourceFactory | undefined,
  ) =>
    Effect.gen(function* () {
      let active:
        | {
            readonly kind: 'public'
            readonly player: ExpoAudioEnginePlayer
            readonly generation: number
            readonly remove: () => void
          }
        | {
            readonly kind: 'private'
            readonly source: PrivateEngineSource
            readonly generation: number
            readonly remove: () => void
          }
        | null = null

      let volume = 1
      let muted = false
      let disposed = false
      const listeners = new Set<(status: EngineStatus) => void>()
      let playRequestedGeneration: number | null = null
      const journey = playbackJourney(journeys)

      const clear = () => {
        const previous = active
        active = null
        playRequestedGeneration = null
        journey.cancel()
        previous?.remove()
      }

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          disposed = true
          clear()
        }),
      )

      return {
        replace: Effect.fn('ExpoAudioEngine.replace')(
          (url: string, generation: number, intent: 'play' | 'paused' = 'play') =>
            Effect.sync(() => {
              clear()

              if (disposed) return

              if (isPrivateAudio(url)) {
                const source = createPrivateSource?.(
                  url,
                  generation,
                  (status) => {
                    if (active?.kind !== 'private' || active.generation !== generation) return

                    if (status.playing && playRequestedGeneration === generation)
                      journey.status({ playing: true, error: null })

                    for (const listener of listeners) listener(status)
                  },
                  () => {
                    if (active?.kind !== 'private' || active.generation !== generation) return
                    journey.fail()
                    const status = { ...active.source.status(), isBuffering: false, playing: false }

                    for (const listener of listeners) listener(status)
                  },
                )

                if (!source) {
                  journey.fail()

                  return
                }

                journey.replace(intent)
                source.setVolume(volume, muted)
                active = { kind: 'private', source, generation, remove: source.remove }

                return
              }

              journey.replace(intent)
              const player = createPlayer()
              player.volume = volume
              player.muted = muted

              const owned = {
                kind: 'public',
                player,
                generation,
                remove: () => {
                  subscription.remove()
                  player.pause()
                  player.clearLockScreenControls()
                  player.remove()
                },
              } satisfies {
                readonly kind: 'public'
                readonly player: ExpoAudioEnginePlayer
                readonly generation: number
                readonly remove: () => void
              }

              active = owned

              const subscription = subscribeToPlaybackStatus(player, platform, (status) => {
                if (active !== owned) return
                const current = player.currentStatus

                if (status.error && current.error === status.error) journey.fail()
                else if (
                  status.playing &&
                  current.playing &&
                  current.isLoaded &&
                  playRequestedGeneration === generation
                )
                  journey.status({ playing: true, error: null })
                const value = toEngineStatus(status, generation)

                for (const listener of listeners) listener(value)
              })

              try {
                player.replace(url)
              } catch (error) {
                journey.fail()
                throw error
              }
            }),
        ),
        clearSource: Effect.sync(clear),
        play: Effect.try({
          try: () => {
            playRequestedGeneration = active?.generation ?? null
            journey.play()

            if (active?.kind === 'private') active.source.play()
            else active?.player.play()
          },
          catch: (cause: unknown) => {
            journey.fail()

            return new PlaybackRejected({ cause })
          },
        }),
        pause: Effect.sync(() => {
          journey.cancel()
          playRequestedGeneration = null

          if (active?.kind === 'private') active.source.pause()
          else active?.player.pause()
        }),
        setVolume: Effect.fn('ExpoAudioEngine.setVolume')((value: number) =>
          Effect.sync(() => {
            volume = Math.max(0, Math.min(1, value))

            if (active?.kind === 'private') active.source.setVolume(volume, muted)
            else if (active) active.player.volume = volume
          }),
        ),
        setMuted: Effect.fn('ExpoAudioEngine.setMuted')((value: boolean) =>
          Effect.sync(() => {
            muted = value

            if (active?.kind === 'private') active.source.setVolume(volume, muted)
            else if (active) active.player.muted = muted
          }),
        ),
        seekTo: Effect.fn('ExpoAudioEngine.seekTo')((seconds: number) =>
          Effect.promise(async () => {
            if (active?.kind === 'private') await active.source.seekTo(seconds)
            else await active?.player.seekTo(seconds)
          }),
        ),
        currentStatus: Effect.sync(() => {
          if (active?.kind === 'private') return active.source.status()

          if (active?.kind === 'public')
            return toEngineStatus(active.player.currentStatus, active.generation)

          return {
            sourceGeneration: null,
            isLoaded: false,
            playing: false,
            didJustFinish: false,
            currentTime: 0,
            duration: 0,
            isBuffering: false,
          }
        }),

        changes: Stream.callback<EngineStatus>((queue) =>
          Effect.gen(function* () {
            const listener = (status: EngineStatus) => {
              Queue.offerUnsafe(queue, status)
            }

            listeners.add(listener)
            yield* Effect.addFinalizer(() =>
              Effect.sync(() => {
                listeners.delete(listener)

                if (listeners.size === 0) journey.cancel()
              }),
            )
          }),
        ),

        setNowPlaying: Effect.fn('ExpoAudioEngine.setNowPlaying')(
          (metadata: NowPlayingMetadata | null) =>
            Effect.sync(() => {
              const player = active?.kind === 'public' ? active.player : null

              if (!player) return

              if (!metadata) {
                player.clearLockScreenControls()

                return
              }

              const lockScreenMetadata: AudioMetadata = { title: metadata.title }

              if (metadata.artist !== undefined) lockScreenMetadata.artist = metadata.artist

              if (metadata.artworkUrl !== undefined)
                lockScreenMetadata.artworkUrl = metadata.artworkUrl

              player.setActiveForLockScreen(true, lockScreenMetadata, {
                showSeekForward: true,
                showSeekBackward: true,
              })
            }),
        ),

        setPositionState: () => Effect.void,

        // expo-audio exposes lock-screen activation/metadata but no JS remote
        // next/previous callback surface, so we keep this seam a no-op here.
        setCommandHandlers: (_handlers: PlaybackCommandHandlers | null) => Effect.void,
      }
    }),
)

export const ExpoAudioEngineLayer = (
  createPlayer: () => ExpoAudioEnginePlayer,
  platform: 'native' | 'web',
  journeys: JourneyObserver = noJourneys,
  createPrivateSource?: PrivateSourceFactory,
) =>
  Layer.effect(
    AudioEngine,
    makeExpoAudioEngine(createPlayer, platform, journeys, createPrivateSource),
  )
