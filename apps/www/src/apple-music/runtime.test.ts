import { Effect, Layer, Option, Schema, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { runWithLayer } from '../features/player/testing'
import {
  notifyMixPlaybackStarted,
  notifySpotifyBrowserPlaybackStarted,
} from '../spotify/audio-coordination'
import { AppleConnection, AppleOperation } from './connection'
import { AppleConnectionLayer } from './runtime'
import { MusicKitBrowser, type MusicKitInstance } from './sdk'

const source = 'https://music.apple.com/za/album/x/123?i=456'

const fixture = () => {
  const requests: Array<{ path: string; body: unknown }> = []
  const events = new Map<string, Set<() => void>>()
  const queue: Array<string> = []
  let cancel = false
  let failWrite = false
  let playingItem: MusicKitInstance['nowPlayingItem']
  let authorized = false
  let playing = false

  const emit = () => {
    for (const listeners of events.values()) for (const listener of listeners) listener()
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
      emit()

      return cancel ? undefined : 'test-user-token'
    },
    unauthorize: async () => {
      music.isAuthorized = false
      emit()
    },
    setQueue: async (options: { readonly song?: string }) => {
      queue.length = 0
      queue.push(options.song ?? '')
      playingItem = { id: options.song ?? '', attributes: { name: 'Song' } }
      music.isPlaying = true
      emit()
    },
    playLater: async (options: { readonly song?: string }) => {
      queue.push(options.song ?? '')
      emit()
    },
    play: async () => {
      music.isPlaying = true
      emit()
    },
    pause: async () => {
      music.isPlaying = false
      emit()
    },
    stop: async () => {
      music.isPlaying = false
      playingItem = undefined
      emit()
    },
    skipToNextItem: async () => {
      music.nowPlayingItemIndex++
      emit()
    },
    addEventListener: (event: string, listener: () => void) => {
      const listeners = events.get(event) ?? new Set()
      listeners.add(listener)
      events.set(event, listeners)
    },
    removeEventListener: (event: string, listener: () => void) => {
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
        yield* perform(AppleOperation.CreatePlaylist({ name: 'Reading list', urls: [source] }))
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
})
