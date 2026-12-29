import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { runWithLayer } from '../features/player/testing'
import {
  notifyMixPlaybackStarted,
  notifySpotifyBrowserPlaybackStarted,
  onAppleBrowserPlaybackStarted,
} from '../spotify/audio-coordination'
import { AppleConnection, AppleOperation } from './connection'
import { AppleConnectionLayer } from './runtime'
import { MusicKitBrowser, type MusicKitInstance } from './sdk'

const source = 'https://music.apple.com/za/album/x/123?i=456'

const fixture = () => {
  const requests: Array<{ path: string; body: unknown }> = []
  const events = new Map<string, Set<(cause: unknown) => void>>()
  const queue: Array<string> = []
  let cancel = false
  let failWrite = false
  let failStop = false
  let failSignout = false
  let failPlay = false
  let playbackError = false
  let playingItem: MusicKitInstance['nowPlayingItem']
  let authorized = false
  let playing = false

  const emit = (name: string, cause?: unknown) => {
    for (const listener of events.get(name) ?? []) listener(cause)
  }

  const changed = () => {
    emit('playbackStateDidChange')
    emit('nowPlayingItemDidChange')
    emit('queueItemsDidChange')
  }

  const music = {
    get isAuthorized() {
      return authorized
    },
    set isAuthorized(value: boolean) {
      authorized = value
    },
    get isPlaying() {
      return playing
    },
    set isPlaying(value: boolean) {
      playing = value
    },
    storefrontId: 'gb',
    get nowPlayingItem() {
      return playingItem
    },
    nowPlayingItemIndex: 0,
    queue: {
      get length() {
        return queue.length
      },
    },
    authorize: async () => {
      music.isAuthorized = !cancel
      emit('authorizationStatusDidChange')

      return cancel ? undefined : 'test-user-token'
    },
    unauthorize: async () => {
      if (failSignout) throw new Error('private signout failure')
      music.isAuthorized = false
      emit('authorizationStatusDidChange')
    },
    setQueue: async (options: { readonly song?: string }) => {
      if (failPlay)
        throw Object.assign(new Error('private subscription detail'), {
          name: 'SUBSCRIPTION_ERROR',
        })
      queue.length = 0
      queue.push(options.song ?? '')
      playingItem = { id: options.song ?? '', attributes: { name: 'Song' } }
      music.isPlaying = true
      changed()
    },
    playLater: async (options: { readonly song?: string }) => {
      queue.push(options.song ?? '')
      changed()
    },
    play: async () => {
      if (playbackError) {
        emit('mediaPlaybackError', { name: 'SUBSCRIPTION_ERROR' })

        return
      }

      music.isPlaying = true
      changed()
    },
    pause: async () => {
      music.isPlaying = false
      changed()
    },
    stop: async () => {
      if (failStop) throw new Error('private stop failure')
      music.isPlaying = false
      playingItem = undefined
      changed()
    },
    skipToNextItem: async () => {
      music.nowPlayingItemIndex++
      changed()
    },
    addEventListener: (event: string, listener: (cause: unknown) => void) => {
      const listeners = events.get(event) ?? new Set()
      listeners.add(listener)
      events.set(event, listeners)
    },
    removeEventListener: (event: string, listener: (cause: unknown) => void) => {
      events.get(event)?.delete(listener)
    },
    api: {
      music: async (
        path: string,
        _query?: Readonly<Record<string, string>>,
        options?: { readonly fetchOptions: RequestInit },
      ) => {
        const body = options?.fetchOptions.body
        const decoded = Schema.decodeUnknownOption(Schema.String)(body)
        requests.push({ path, body: Option.isSome(decoded) ? JSON.parse(decoded.value) : null })

        if (failWrite && options) throw new Error('test-user-token must not leak')

        return { data: { data: [{ id: '789' }] } }
      },
    },
  } satisfies MusicKitInstance

  const layer = AppleConnectionLayer.pipe(
    Layer.provide(
      Layer.succeed(MusicKitBrowser, {
        load: Effect.succeed({
          configure: async () => {},
          getInstance: () => music,
        }),
        token: Effect.succeed({ token: 'developer-test-token', expiresAt: Date.now() + 3600_000 }),
      }),
    ),
  )

  return {
    layer,
    music,
    requests,
    events,
    emit,
    failStop: () => {
      failStop = true
    },
    failSignout: () => {
      failSignout = true
    },
    allowSignout: () => {
      failSignout = false
    },
    failPlay: () => {
      failPlay = true
    },
    failPlaybackEvent: () => {
      playbackError = true
    },
    cancel: () => {
      cancel = true
    },
    failWrite: () => {
      failWrite = true
    },
  }
}

const perform = (operation: AppleOperation) =>
  Effect.flatMap(AppleConnection, (connection) => connection.perform(operation))

describe('Apple browser connection', () => {
  it('reports an SDK playback error even when the playback promise resolves', async () => {
    const f = fixture()
    await runWithLayer(
      f.layer,
      Effect.gen(function* () {
        yield* (yield* AppleConnection).prepare
        yield* perform(AppleOperation.Connect())
        f.failPlaybackEvent()
        expect(yield* Effect.result(perform(AppleOperation.Resume()))).toMatchObject({
          failure: { message: 'An active Apple Music subscription is required.' },
        })
      }),
    )
  })
  it('resolves the listener region, plays full songs through MusicKit and saves with listener consent', async () => {
    const f = fixture()
    await runWithLayer(
      f.layer,
      Effect.gen(function* () {
        const connection = yield* AppleConnection
        yield* connection.prepare
        expect(f.requests).toEqual([])
        expect((yield* Effect.result(perform(AppleOperation.Play({ url: source }))))._tag).toBe(
          'Failure',
        )
        yield* perform(AppleOperation.Connect())
        yield* perform(AppleOperation.Play({ url: source }))
        expect(f.music.isPlaying).toBe(true)
        expect(f.requests[0]?.path).toBe('/v1/catalog/gb/songs')
        const snapshot = yield* Stream.runHead(connection.snapshots)
        expect(snapshot).toMatchObject({ value: { currentId: '456', playing: true } })
        yield* perform(AppleOperation.Queue({ url: source }))
        yield* perform(AppleOperation.Save({ url: source }))
        expect(f.requests.at(-1)?.path).toBe('/v1/me/library?ids[songs]=789')
        yield* perform(
          AppleOperation.CreatePlaylist({
            exportId: 'document-1',
            name: 'Reading list',
            urls: [source],
          }),
        )
        expect(f.requests.at(-1)).toEqual({
          path: '/v1/me/library/playlists',
          body: {
            attributes: { name: 'Reading list', isPublic: false },
            relationships: { tracks: { data: [{ id: '789', type: 'songs' }] } },
          },
        })
        yield* perform(AppleOperation.Disconnect())
        expect(f.music.isAuthorized).toBe(false)
        expect(f.music.isPlaying).toBe(false)
      }),
    )
    expect([...f.events.values()].every((listeners) => listeners.size === 0)).toBe(true)
  })

  it('does not treat cancelled authorization as connected, and never exposes provider error text', async () => {
    const f = fixture()
    await runWithLayer(
      f.layer,
      Effect.gen(function* () {
        const connection = yield* AppleConnection
        yield* connection.prepare
        f.cancel()
        expect(yield* Effect.result(perform(AppleOperation.Connect()))).toMatchObject({
          failure: { message: 'Apple sign-in was cancelled. You can try again.' },
        })
        f.music.isAuthorized = true
        f.failWrite()
        expect(
          JSON.stringify(yield* Effect.result(perform(AppleOperation.Save({ url: source })))),
        ).not.toContain('test-user-token')
        expect(
          yield* Effect.result(
            perform(
              AppleOperation.CreatePlaylist({
                exportId: 'document-1',
                name: 'Reading list',
                urls: [source],
              }),
            ),
          ),
        ).toMatchObject({ failure: { writeOutcome: 'unknown' } })
      }),
    )
  })

  it('pauses Apple playback when a GBFM mix or browser Spotify starts and removes listeners on disposal', async () => {
    const f = fixture()
    await runWithLayer(
      f.layer,
      Effect.gen(function* () {
        yield* (yield* AppleConnection).prepare
        yield* perform(AppleOperation.Connect())
        yield* perform(AppleOperation.Play({ url: source }))
        notifyMixPlaybackStarted()
        yield* Effect.yieldNow
        expect(f.music.isPlaying).toBe(false)
        yield* perform(AppleOperation.Play({ url: source }))
        notifySpotifyBrowserPlaybackStarted()
        yield* Effect.yieldNow
        expect(f.music.isPlaying).toBe(false)
      }),
    )
    expect([...f.events.values()].every((listeners) => listeners.size === 0)).toBe(true)
  })

  it('coordinates only actual playback transitions, including playback outside GBFM commands', async () => {
    const f = fixture()
    let starts = 0

    const unsubscribe = onAppleBrowserPlaybackStarted(() => {
      starts++
    })

    try {
      await runWithLayer(
        f.layer,
        Effect.gen(function* () {
          yield* (yield* AppleConnection).prepare
          yield* perform(AppleOperation.Connect())
          f.failPlay()
          yield* Effect.result(perform(AppleOperation.Play({ url: source })))
          expect(starts).toBe(0)
          f.music.isPlaying = true
          f.emit('playbackStateDidChange')
          f.emit('queueItemsDidChange')
          expect(starts).toBe(1)
          f.music.isPlaying = false
          f.emit('playbackStateDidChange')
          f.music.isPlaying = true
          f.emit('playbackStateDidChange')
          expect(starts).toBe(2)
        }),
      )
    } finally {
      unsubscribe()
    }
  })

  it('still signs out when stop fails, and quarantines a grant when sign-out fails', async () => {
    const f = fixture()
    await runWithLayer(
      f.layer,
      Effect.gen(function* () {
        const connection = yield* AppleConnection
        yield* connection.prepare
        yield* perform(AppleOperation.Connect())
        yield* perform(AppleOperation.Play({ url: source }))
        f.failStop()
        yield* perform(AppleOperation.Disconnect())
        expect(f.music.isAuthorized).toBe(false)
        expect(f.music.isPlaying).toBe(false)
        yield* perform(AppleOperation.Connect())
        f.failSignout()
        expect(yield* Effect.result(perform(AppleOperation.Disconnect()))).toMatchObject({
          failure: {
            message: 'Apple sign-out could not be confirmed. Reload before reconnecting.',
          },
        })
        expect(yield* Stream.runHead(connection.snapshots)).toMatchObject({
          value: { ready: false, connected: false, currentId: null },
        })
        expect(yield* Effect.result(perform(AppleOperation.Save({ url: source })))).toMatchObject({
          failure: { message: 'Prepare Apple Music before connecting.' },
        })
        expect(f.requests.filter(({ path }) => path.startsWith('/v1/me/'))).toEqual([])
        f.allowSignout()
        yield* connection.prepare
        expect(f.music.isAuthorized).toBe(false)
        expect(yield* Stream.runHead(connection.snapshots)).toMatchObject({
          value: { ready: true, connected: false },
        })
      }),
    )
  })

  it('does not inherit a listener grant on a new root and classifies SDK playback error events', async () => {
    const f = fixture()
    f.music.isAuthorized = true
    await runWithLayer(
      f.layer,
      Effect.gen(function* () {
        const connection = yield* AppleConnection
        yield* connection.prepare
        expect(f.music.isAuthorized).toBe(false)
        yield* perform(AppleOperation.Connect())
        f.emit('mediaPlaybackError', {
          name: 'USER_INTERACTION_REQUIRED',
          message: 'private provider detail',
        })
        const snapshot = yield* Stream.runHead(connection.snapshots)
        expect(snapshot).toMatchObject({
          value: { error: 'Press Play again to allow browser audio.' },
        })
        expect(JSON.stringify(snapshot)).not.toContain('private provider detail')
        f.emit('mediaPlaybackError', { name: 'USER_INTERACTION_REQUIRED' })
        expect(yield* Stream.runHead(connection.snapshots)).toMatchObject({
          value: { errorSequence: 2, error: 'Press Play again to allow browser audio.' },
        })
      }),
    )
    expect(f.music.isAuthorized).toBe(false)
  })
})
