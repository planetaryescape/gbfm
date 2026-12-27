import { previewRefreshDelay } from '@gbfm/core/media-preview-policy'
import { Effect, Redacted } from 'effect'

import {
  PrivatePreviewUnavailable,
  requestPrivatePreviewGrant,
  type PrivatePreviewNative,
  type PrivatePreviewStatus,
} from './privatePreviewNative'

type ActivePreview = {
  readonly generation: string
  readonly token: Redacted.Redacted
  readonly mediaUrl: string
  cancelRefresh: (() => void) | null
  prepared: boolean
  pendingSeek: number | null
}

type PreviewClock = {
  readonly now: () => number
  readonly schedule: (task: () => void, milliseconds: number) => () => void
}

const systemClock: PreviewClock = {
  now: Date.now,
  schedule: (task, milliseconds) => {
    const timer = setTimeout(task, milliseconds)

    return () => clearTimeout(timer)
  },
}

export class PrivatePreviewController {
  private active: ActivePreview | null = null
  private revision = 0
  private playing = false
  private volume = 1
  private muted = false
  private readonly clock: PreviewClock

  constructor(
    private readonly native: Pick<
      PrivatePreviewNative,
      'begin' | 'grant' | 'install' | 'prepare' | 'play' | 'pause' | 'seek' | 'volume' | 'clear'
    >,
    private readonly onFailure: (error: PrivatePreviewUnavailable) => void,
    clock: PreviewClock = systemClock,
  ) {
    this.clock = clock
  }

  async open(input: {
    readonly apiUrl: string
    readonly mediaUrl: string
    readonly origin: string
    readonly token: Redacted.Redacted
  }): Promise<void> {
    const revision = ++this.revision
    const previous = this.active
    this.active = null
    this.playing = false

    if (previous) await this.dispose(previous)

    if (this.revision !== revision) return

    let generation: string

    try {
      generation = await this.native.begin(input.apiUrl, input.mediaUrl, input.origin)
    } catch {
      throw new PrivatePreviewUnavailable()
    }

    const active: ActivePreview = {
      generation,
      token: input.token,
      mediaUrl: input.mediaUrl,
      cancelRefresh: null,
      prepared: false,
      pendingSeek: null,
    }

    if (this.revision !== revision) {
      await this.dispose(active)

      return
    }

    this.active = active

    try {
      await this.renew(active)

      if (this.active !== active) return
      await this.native.prepare(generation)

      if (this.active !== active) return
      active.prepared = true
      await this.native.volume(generation, this.volume, this.muted)

      if (this.active !== active) return

      if (active.pendingSeek !== null) {
        await this.native.seek(generation, active.pendingSeek)
        active.pendingSeek = null
      }

      if (this.active !== active) return

      if (this.playing) await this.native.play(generation)
    } catch {
      if (this.active === active) {
        this.active = null
        await this.dispose(active)
      }

      throw new PrivatePreviewUnavailable()
    }
  }

  async play(): Promise<void> {
    this.playing = true
    const active = this.active

    if (!active || !active.prepared) return

    try {
      await this.native.play(active.generation)
    } catch {
      throw new PrivatePreviewUnavailable()
    }
  }

  async pause(): Promise<void> {
    this.playing = false
    const active = this.active

    if (!active || !active.prepared) return

    try {
      await this.native.pause(active.generation)
    } catch {
      throw new PrivatePreviewUnavailable()
    }
  }

  async seek(seconds: number): Promise<PrivatePreviewStatus | null> {
    const active = this.active

    if (!active) throw new PrivatePreviewUnavailable()

    if (!Number.isFinite(seconds) || seconds < 0) throw new PrivatePreviewUnavailable()

    if (!active.prepared) {
      active.pendingSeek = seconds

      return null
    }

    try {
      return await this.native.seek(active.generation, seconds)
    } catch {
      throw new PrivatePreviewUnavailable()
    }
  }

  ownsGeneration(generation: string): boolean {
    return this.active?.generation === generation
  }

  async setVolume(volume: number, muted: boolean): Promise<void> {
    if (!Number.isFinite(volume)) throw new PrivatePreviewUnavailable()
    this.volume = Math.max(0, Math.min(1, volume))
    this.muted = muted
    const active = this.active

    if (!active || !active.prepared) return

    try {
      await this.native.volume(active.generation, this.volume, muted)
    } catch {
      throw new PrivatePreviewUnavailable()
    }
  }

  async close(): Promise<void> {
    this.revision++
    this.playing = false
    const active = this.active
    this.active = null

    if (active) await this.dispose(active)
  }

  private async renew(active: ActivePreview): Promise<void> {
    const grant = await Effect.runPromise(
      requestPrivatePreviewGrant(
        this.native,
        active.generation,
        active.token,
        active.mediaUrl,
        this.clock.now(),
      ),
    )

    if (this.active !== active) return
    await this.native.install(active.generation, Redacted.value(grant.grant), grant.expiresAt)

    if (this.active !== active) return
    const remaining = grant.expiresAt - this.clock.now()

    if (remaining <= 1_000) throw new PrivatePreviewUnavailable()

    const delay = Math.min(
      previewRefreshDelay(grant.expiresAt, this.clock.now()),
      remaining - 1_000,
    )

    active.cancelRefresh = this.clock.schedule(() => {
      active.cancelRefresh = null
      void this.renew(active).catch(() => {
        if (this.active !== active) return
        this.active = null
        void this.dispose(active).then(
          () => this.onFailure(new PrivatePreviewUnavailable()),
          () => this.onFailure(new PrivatePreviewUnavailable()),
        )
      })
    }, delay)
  }

  private async dispose(active: ActivePreview): Promise<void> {
    active.cancelRefresh?.()
    active.cancelRefresh = null

    try {
      await this.native.clear(active.generation)
    } catch {
      throw new PrivatePreviewUnavailable()
    }
  }
}

export const makePrivatePreviewController = Effect.fn('PrivatePreview.makeController')(function* (
  native: ConstructorParameters<typeof PrivatePreviewController>[0],
  onFailure: (error: PrivatePreviewUnavailable) => void,
) {
  return yield* Effect.acquireRelease(
    Effect.sync(() => new PrivatePreviewController(native, onFailure)),
    (controller) =>
      Effect.tryPromise({
        try: () => controller.close(),
        catch: () => new PrivatePreviewUnavailable(),
      }).pipe(Effect.catch((error) => Effect.sync(() => onFailure(error)))),
  )
})
