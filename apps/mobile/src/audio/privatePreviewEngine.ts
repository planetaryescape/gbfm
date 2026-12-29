import type { EngineStatus } from '@gbfm/player'
import { Effect, Option, type Redacted, Schema } from 'effect'

import { PrivatePreviewController } from './privatePreviewController'
import {
  PrivatePreviewCloseFailed,
  PrivatePreviewUnavailable,
  type PrivatePreviewNative,
} from './privatePreviewNative'

const NativeStatus = Schema.Struct({
  generation: Schema.String,
  isLoaded: Schema.Boolean,
  playing: Schema.Boolean,
  didJustFinish: Schema.Boolean,
  currentTime: Schema.Number,
  duration: Schema.Number,
  isBuffering: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
})

type PrivateSourceInput = {
  readonly apiUrl: string
  readonly mediaUrl: string
  readonly origin: string
  readonly token: Redacted.Redacted
}

export type PrivateEngineSource = {
  readonly status: () => EngineStatus
  readonly play: () => void
  readonly pause: () => void
  readonly seekTo: (seconds: number) => Promise<void>
  readonly setVolume: (volume: number, muted: boolean) => void
  readonly remove: () => void
}

export const createPrivateEngineSource = (
  native: PrivatePreviewNative,
  input: PrivateSourceInput,
  generation: number,
  onStatus: (status: EngineStatus) => void,
  onFailure: (error: PrivatePreviewUnavailable | PrivatePreviewCloseFailed) => void,
): PrivateEngineSource => {
  let closed = false
  let failed = false
  let failureReported = false

  let current: EngineStatus = {
    sourceGeneration: generation,
    isLoaded: false,
    playing: false,
    didJustFinish: false,
    currentTime: 0,
    duration: 0,
    isBuffering: true,
  }

  const reportFailure = (error: PrivatePreviewUnavailable | PrivatePreviewCloseFailed) => {
    if (failureReported) return
    failureReported = true
    Effect.runFork(Effect.sync(() => onFailure(error)))
  }

  const fail = () => {
    if (closed || failed) return
    failed = true
    current = { ...current, isLoaded: false, playing: false, isBuffering: false }
    Effect.runFork(Effect.sync(() => onStatus(current)))
    reportFailure(new PrivatePreviewUnavailable())
    void controller.close().catch(() => reportFailure(new PrivatePreviewCloseFailed()))
  }

  const controller = new PrivatePreviewController(native, fail)

  const acceptStatus = (value: typeof NativeStatus.Type) => {
    const decoded = Schema.decodeUnknownOption(NativeStatus)(value)

    if (closed || failed || Option.isNone(decoded)) return
    const status = decoded.value

    if (!controller.ownsGeneration(status.generation)) return

    if (!Number.isFinite(status.currentTime) || !Number.isFinite(status.duration)) {
      fail()

      return
    }

    if (status.error) {
      fail()

      return
    }

    current = {
      sourceGeneration: generation,
      isLoaded: status.isLoaded,
      playing: status.playing,
      didJustFinish: status.didJustFinish,
      currentTime: status.currentTime,
      duration: status.duration,
      isBuffering: status.isBuffering,
    }
    onStatus(current)
  }

  const subscription = native.addListener('status', acceptStatus)

  const run = (operation: Promise<void>) => {
    void operation.catch(fail)
  }

  run(controller.open(input))

  return {
    status: () => current,
    play: () => run(controller.play()),
    pause: () => run(controller.pause()),
    seekTo: async (seconds) => {
      try {
        const status = await controller.seek(seconds)

        if (status) acceptStatus(status)
      } catch {
        fail()
      }
    },
    setVolume: (volume, muted) => run(controller.setVolume(volume, muted)),
    remove: () => {
      if (closed) return
      closed = true
      subscription.remove()
      void controller.close().catch(() => reportFailure(new PrivatePreviewCloseFailed()))
    },
  }
}
