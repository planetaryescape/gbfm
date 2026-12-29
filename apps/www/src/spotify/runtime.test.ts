import {
  SPOTIFY_BROWSER_DEVICE_PREFERENCE,
  SPOTIFY_PREFERRED_DEVICE_KEY,
  SpotifyBrowser,
  SpotifyWebPlayerError,
  type Device,
  type SpotifyWebPlayerController,
  type SpotifyWebPlayerSnapshot,
} from '@gbfm/spotify'
import { Effect, Layer, Predicate } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { describe, expect, it } from 'vitest'

import { runWithLayer } from '../features/player/testing'
import { onSpotifyBrowserPlaybackStarted } from './audio-coordination'
import { SpotifyConnection } from './connection'
import { playlistWriteJournalKey } from './playlist-journal'
import { makeSpotifyConnectionLayer } from './runtime'

const trackUrl = 'https://open.spotify.com/track/4iV5W9uYEdYUVa79Axb7Rh'

const trackUri = 'spotify:track:4iV5W9uYEdYUVa79Axb7Rh'

const makeStorage = (initial: Record<string, string> = {}): Storage => {
  const values = new Map(Object.entries(initial))

  return {
    get length() {
      return values.size
    },
    clear: () => {
      values.clear()
    },
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => Array.from(values.keys())[index] ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
}

const makeHistoryStub = (): History => ({
  length: 0,
  scrollRestoration: 'auto',
  state: null,
  back: () => undefined,
  forward: () => undefined,
  go: () => undefined,
  pushState: () => undefined,
  replaceState: () => undefined,
})

const makeDevice = (overrides: Partial<Device> = {}): Device => ({
  id: 'mac-1',
  is_active: false,
  is_private_session: false,
  is_restricted: false,
  name: 'MacBook Pro',
  type: 'Computer',
  volume_percent: 60,
  ...overrides,
})

const makeFakeBrowserPlayer = (options?: {
  readonly supported?: boolean
  readonly deviceId?: string
  readonly connectError?: SpotifyWebPlayerError
}) => {
  let snapshot: SpotifyWebPlayerSnapshot = {
    status: 'idle',
    deviceId: null,
    paused: true,
    track: null,
    positionMs: 0,
    durationMs: 0,
  }

  let connectCalls = 0
  let activateCalls = 0
  let disconnectCalls = 0
  let toggleCalls = 0

  const controller: SpotifyWebPlayerController = {
    isSupported: () => options?.supported ?? true,
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    connect: () => {
      connectCalls += 1

      if (options?.connectError) return Effect.fail(options.connectError)
      const deviceId = options?.deviceId ?? 'browser-device-1'

      snapshot = {
        ...snapshot,
        status: 'ready',
        deviceId,
        paused: false,
      }

      return Effect.succeed(deviceId)
    },
    activateElement: () =>
      Effect.sync(() => {
        activateCalls += 1
      }),
    pause: () =>
      Effect.sync(() => {
        snapshot = { ...snapshot, paused: true }
      }),
    resume: () =>
      Effect.sync(() => {
        snapshot = { ...snapshot, paused: false }
      }),
    togglePlay: () =>
      Effect.sync(() => {
        toggleCalls += 1
        snapshot = { ...snapshot, paused: !snapshot.paused }
      }),
    nextTrack: () => Effect.void,
    previousTrack: () => Effect.void,
    disconnect: () =>
      Effect.sync(() => {
        disconnectCalls += 1
        snapshot = {
          status: 'disconnected',
          deviceId: null,
          paused: true,
          track: null,
          positionMs: 0,
          durationMs: 0,
        }
      }),
  }

  return {
    controller,
    counts: () => ({ connectCalls, activateCalls, disconnectCalls, toggleCalls }),
  }
}

interface CapturedRequest {
  readonly method: string
  readonly url: string
  readonly body: unknown
}

const makeSpotifyBrowserFixture = (options: {
  readonly devices: Array<Device>
  readonly playResponse?: () => Response
  readonly respond?: (input: {
    readonly url: URL
    readonly method: string
    readonly body: unknown
  }) => Response | null
}) => {
  const requests: Array<CapturedRequest> = []

  const localStorage = makeStorage({
    'spotify-effect:tokens': JSON.stringify({
      accessToken: 'token',
      refreshToken: 'refresh',
      accessTokenExpiresAt: Date.now() + 3_600_000,
    }),
  })

  const sessionStorage = makeStorage()

  const httpClientLayer = Layer.succeed(
    HttpClient.HttpClient,
    HttpClient.make((request, url) => {
      const bodyText = Predicate.isTagged(request.body, 'Uint8Array')
        ? new TextDecoder().decode(request.body.body)
        : undefined

      const body: unknown = bodyText ? JSON.parse(bodyText) : undefined
      requests.push({ method: request.method, url: url.toString(), body })
      const handled = options.respond?.({ url, method: request.method, body })

      if (handled) return Effect.succeed(HttpClientResponse.fromWeb(request, handled))

      if (url.pathname === '/v1/me/player/devices') {
        return Effect.succeed(
          HttpClientResponse.fromWeb(
            request,
            Response.json({ devices: options.devices }, { status: 200 }),
          ),
        )
      }

      if (url.pathname === '/v1/me/player/play') {
        const response = options.playResponse
          ? options.playResponse()
          : new Response(null, { status: 204 })

        return Effect.succeed(HttpClientResponse.fromWeb(request, response))
      }

      if (url.pathname === '/v1/me/player' && request.method === 'PUT') {
        return Effect.succeed(
          HttpClientResponse.fromWeb(request, new Response(null, { status: 204 })),
        )
      }

      return Effect.succeed(
        HttpClientResponse.fromWeb(
          request,
          Response.json({ error: { status: 404, message: 'Unhandled' } }, { status: 404 }),
        ),
      )
    }),
  )

  return {
    layer: SpotifyBrowser.layer({
      clientId: 'fixture-client',
      redirectUri: 'https://goosebumps.fm/spotify/callback',
      httpClientLayer,
      session: {
        sessionStorage,
        localStorage,
        history: makeHistoryStub(),
      },
    }),
    requests,
  }
}

describe('web Spotify playback discovery and browser fallback', () => {
  it('targets an available idle device by device_id instead of rejecting it', async () => {
    const idleMac = makeDevice({ id: 'mac-idle', name: 'MacBook Pro', is_active: false })
    const fixture = makeSpotifyBrowserFixture({ devices: [idleMac] })
    const fakePlayer = makeFakeBrowserPlayer({ supported: true })

    const layer = makeSpotifyConnectionLayer({
      storage: makeStorage(),
      getBrowserPlayer: () => fakePlayer.controller,
      isBrowserPlaybackSupported: () => true,
    }).pipe(Layer.provide(fixture.layer))

    const result = await runWithLayer(
      layer,
      Effect.gen(function* () {
        const connection = yield* SpotifyConnection

        return yield* connection.playback({ action: 'play', url: trackUrl })
      }),
    )

    expect(result).toBe('Playing on MacBook Pro.')

    const playRequest = fixture.requests.find((request) =>
      request.url.includes('/v1/me/player/play'),
    )

    expect(playRequest?.url).toContain('device_id=mac-idle')
    expect(playRequest?.body).toEqual({ uris: ['spotify:track:4iV5W9uYEdYUVa79Axb7Rh'] })
    expect(fakePlayer.counts().connectCalls).toBe(0)
  })

  it('boots the in-browser Web Playback SDK when no external Spotify device exists and pauses the mix player', async () => {
    const fixture = makeSpotifyBrowserFixture({ devices: [] })
    const fakePlayer = makeFakeBrowserPlayer({ supported: true, deviceId: 'browser-tab-1' })
    let mixPaused = 0

    const unsubscribe = onSpotifyBrowserPlaybackStarted(() => {
      mixPaused += 1
    })

    try {
      const layer = makeSpotifyConnectionLayer({
        storage: makeStorage(),
        getBrowserPlayer: () => fakePlayer.controller,
        isBrowserPlaybackSupported: () => true,
      }).pipe(Layer.provide(fixture.layer))

      const result = await runWithLayer(
        layer,
        Effect.gen(function* () {
          const connection = yield* SpotifyConnection

          return yield* connection.playback({ action: 'play', url: trackUrl })
        }),
      )

      expect(result).toEqual({
        notice: 'Playing in this browser.',
        browser: {
          ready: true,
          deviceId: 'browser-tab-1',
          paused: false,
          trackName: null,
          artistName: null,
        },
      })

      const playRequest = fixture.requests.find((request) =>
        request.url.includes('/v1/me/player/play'),
      )

      expect(playRequest?.url).toContain('device_id=browser-tab-1')
      expect(fakePlayer.counts().connectCalls).toBe(1)
      expect(fakePlayer.counts().activateCalls).toBe(1)
      expect(mixPaused).toBe(1)
    } finally {
      unsubscribe()
    }
  })

  it('returns an Open in Spotify handoff link when no device exists and browser playback is unsupported', async () => {
    const fixture = makeSpotifyBrowserFixture({ devices: [] })
    const fakePlayer = makeFakeBrowserPlayer({ supported: false })

    const layer = makeSpotifyConnectionLayer({
      storage: makeStorage(),
      getBrowserPlayer: () => fakePlayer.controller,
      isBrowserPlaybackSupported: () => false,
    }).pipe(Layer.provide(fixture.layer))

    const result = await runWithLayer(
      layer,
      Effect.gen(function* () {
        const connection = yield* SpotifyConnection

        return yield* connection.playback({ action: 'play', url: trackUrl })
      }),
    )

    expect(result).toEqual({
      notice: 'No active Spotify device. Open Spotify to play this.',
      openUrl: trackUrl,
    })
    expect(fakePlayer.counts().connectCalls).toBe(0)
  })

  it('surfaces a Premium error with openUrl when the browser player rejects a non-Premium account', async () => {
    const fixture = makeSpotifyBrowserFixture({ devices: [] })

    const fakePlayer = makeFakeBrowserPlayer({
      supported: true,
      connectError: new SpotifyWebPlayerError({
        reason: 'account',
        message: 'Spotify Premium required',
      }),
    })

    const layer = makeSpotifyConnectionLayer({
      storage: makeStorage(),
      getBrowserPlayer: () => fakePlayer.controller,
      isBrowserPlaybackSupported: () => true,
    }).pipe(Layer.provide(fixture.layer))

    const error = await runWithLayer(
      layer,
      Effect.flip(
        Effect.gen(function* () {
          const connection = yield* SpotifyConnection

          return yield* connection.playback({ action: 'play', url: trackUrl })
        }),
      ),
    )

    expect(error.message).toBe('Spotify Premium is required to play music here.')
    expect(error.openUrl).toBe(trackUrl)
  })

  it('honors an explicit browser playback preference even when an external device is active', async () => {
    const activePhone = makeDevice({
      id: 'phone-1',
      name: 'iPhone',
      type: 'Smartphone',
      is_active: true,
    })

    const fixture = makeSpotifyBrowserFixture({ devices: [activePhone] })
    const fakePlayer = makeFakeBrowserPlayer({ supported: true, deviceId: 'browser-tab-2' })

    const layer = makeSpotifyConnectionLayer({
      storage: makeStorage({
        [SPOTIFY_PREFERRED_DEVICE_KEY]: SPOTIFY_BROWSER_DEVICE_PREFERENCE,
      }),
      getBrowserPlayer: () => fakePlayer.controller,
      isBrowserPlaybackSupported: () => true,
    }).pipe(Layer.provide(fixture.layer))

    const result = await runWithLayer(
      layer,
      Effect.gen(function* () {
        const connection = yield* SpotifyConnection

        return yield* connection.playback({ action: 'play', url: trackUrl })
      }),
    )

    expect(Predicate.isString(result) ? result : result.notice).toBe('Playing in this browser.')

    const playRequest = fixture.requests.find((request) =>
      request.url.includes('/v1/me/player/play'),
    )

    expect(playRequest?.url).toContain('device_id=browser-tab-2')
  })

  it('persists device selection and transfers active playback when switching devices', async () => {
    const activeMac = makeDevice({ id: 'mac-1', name: 'MacBook', is_active: true })
    const idleSpeaker = makeDevice({ id: 'speaker-1', name: 'Studio', type: 'Speaker' })
    const storage = makeStorage()
    const fixture = makeSpotifyBrowserFixture({ devices: [activeMac, idleSpeaker] })
    const fakePlayer = makeFakeBrowserPlayer({ supported: true })

    const layer = makeSpotifyConnectionLayer({
      storage,
      getBrowserPlayer: () => fakePlayer.controller,
      isBrowserPlaybackSupported: () => true,
    }).pipe(Layer.provide(fixture.layer))

    const state = await runWithLayer(
      layer,
      Effect.gen(function* () {
        const connection = yield* SpotifyConnection

        return yield* connection.selectDevice!('speaker-1')
      }),
    )

    expect(storage.getItem(SPOTIFY_PREFERRED_DEVICE_KEY)).toBe('speaker-1')

    const transfer = fixture.requests.find(
      (request) => request.method === 'PUT' && request.url.endsWith('/v1/me/player'),
    )

    expect(transfer?.body).toEqual({ device_ids: ['speaker-1'] })
    expect(state.preferredDeviceId).toBe('speaker-1')
    expect(state.devices.map((device) => device.id)).toEqual(['mac-1', 'speaker-1'])
  })

  it('maps NO_ACTIVE_DEVICE errors with an Open in Spotify fallback link', async () => {
    const activeMac = makeDevice({ id: 'mac-1', name: 'MacBook', is_active: true })

    const fixture = makeSpotifyBrowserFixture({
      devices: [activeMac],
      playResponse: () =>
        Response.json(
          {
            error: {
              status: 404,
              message: 'Player command failed: No active device found',
              reason: 'NO_ACTIVE_DEVICE',
            },
          },
          { status: 404 },
        ),
    })

    const fakePlayer = makeFakeBrowserPlayer({ supported: true })

    const layer = makeSpotifyConnectionLayer({
      storage: makeStorage(),
      getBrowserPlayer: () => fakePlayer.controller,
      isBrowserPlaybackSupported: () => true,
    }).pipe(Layer.provide(fixture.layer))

    const error = await runWithLayer(
      layer,
      Effect.flip(
        Effect.gen(function* () {
          const connection = yield* SpotifyConnection

          return yield* connection.playback({ action: 'play', url: trackUrl })
        }),
      ),
    )

    expect(error.message).toContain('No active Spotify device')
    expect(error.openUrl).toBe(trackUrl)
  })
})

const playlist = (
  id: string,
  owner: string,
  options: { readonly collaborative?: boolean; readonly total?: number } = {},
) => ({
  collaborative: options.collaborative ?? false,
  external_urls: {},
  href: `https://api.spotify.com/v1/playlists/${id}`,
  id,
  images: [],
  name: `Playlist ${id}`,
  owner: {
    display_name: owner === 'me' ? 'Listener' : 'Someone else',
    external_urls: {},
    href: `https://api.spotify.com/v1/users/${owner}`,
    id: owner,
    type: 'user',
    uri: `spotify:user:${owner}`,
  },
  tracks: { href: `https://api.spotify.com/v1/playlists/${id}/tracks`, total: options.total ?? 1 },
  type: 'playlist',
  uri: `spotify:playlist:${id}`,
})

const page = <A>(items: Array<A>, next: string | null = null) => ({
  href: 'https://api.spotify.com/v1/page',
  items,
  limit: 50,
  next,
  offset: 0,
  previous: null,
  total: items.length,
})

const profile = {
  display_name: 'Listener',
  external_urls: {},
  href: 'https://api.spotify.com/v1/users/me',
  id: 'me',
  images: [],
  type: 'user',
  uri: 'spotify:user:me',
}

const playlistConnection = (connection: SpotifyConnection['Service']) => {
  if (!connection.playlists) throw new Error('Expected a Spotify playlist connection')

  return connection.playlists
}

describe('Spotify playlist inspection and append', () => {
  it('lists only owned playlists across pages', async () => {
    const fixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        if (url.pathname === '/v1/me/playlists') {
          if (url.searchParams.get('offset') === '0')
            return Response.json(
              page([playlist('owned', 'me', { total: 4 }), playlist('followed', 'other')], 'next'),
            )

          return Response.json(
            page([
              playlist('shared', 'other', { collaborative: true }),
              playlist('another-followed', 'other'),
            ]),
          )
        }

        return null
      },
    })

    const layer = makeSpotifyConnectionLayer().pipe(Layer.provide(fixture.layer))

    const playlists = await runWithLayer(
      layer,
      Effect.flatMap(SpotifyConnection, (connection) => playlistConnection(connection).list),
    )

    expect(playlists).toEqual([
      {
        id: 'owned',
        name: 'Playlist owned',
        ownerName: 'Listener',
        trackCount: 4,
        collaborative: false,
        owned: true,
      },
    ])
  })

  it('inspects every playlist page and appends only missing track URIs after a fresh read', async () => {
    const storage = makeStorage()

    const fixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url, method }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'GET') {
          if (url.searchParams.get('offset') === '0')
            return Response.json(
              page(
                [
                  {
                    added_at: null,
                    added_by: null,
                    is_local: false,
                    track: { uri: 'spotify:track:existing' },
                  },
                ],
                'next',
              ),
            )

          return Response.json(
            page([
              {
                added_at: null,
                added_by: null,
                is_local: false,
                track: { uri: 'spotify:track:second' },
              },
            ]),
          )
        }

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'POST')
          return Response.json({ snapshot_id: 'snapshot-1' })

        return null
      },
    })

    const layer = makeSpotifyConnectionLayer({ storage }).pipe(Layer.provide(fixture.layer))

    const result = await runWithLayer(
      layer,
      Effect.gen(function* () {
        const connection = playlistConnection(yield* SpotifyConnection)
        const snapshot = yield* connection.inspect('pl-1')

        const added = yield* connection.append({
          playlistId: 'pl-1',
          uris: ['spotify:track:new', 'spotify:track:new'],
        })

        return { snapshot, added }
      }),
    )

    expect(result).toEqual({
      snapshot: {
        playlistId: 'pl-1',
        uris: ['spotify:track:existing', 'spotify:track:second'],
      },
      added: {
        playlistId: 'pl-1',
        uris: ['spotify:track:new'],
        snapshot: {
          playlistId: 'pl-1',
          uris: ['spotify:track:existing', 'spotify:track:second', 'spotify:track:new'],
        },
      },
    })

    const appendRequest = fixture.requests.find(
      (request) => request.method === 'POST' && request.url.endsWith('/v1/playlists/pl-1/tracks'),
    )

    expect(appendRequest?.body).toEqual({ uris: ['spotify:track:new'] })

    const requestMethods = fixture.requests
      .filter((request) => request.url.includes('/v1/playlists/pl-1/tracks'))
      .map((request) => request.method)

    expect(requestMethods).toEqual(['GET', 'GET', 'GET', 'GET', 'POST'])
    expect(storage.getItem(playlistWriteJournalKey('me', 'pl-1'))).toBeNull()
  })

  it('re-reads the target before POST and skips tracks already present remotely', async () => {
    const fixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url, method }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'GET')
          return Response.json(
            page([
              {
                added_at: null,
                added_by: null,
                is_local: false,
                track: { uri: trackUri },
              },
            ]),
          )

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'POST')
          return Response.json({ snapshot_id: 'should-not-run' })

        return null
      },
    })

    const layer = makeSpotifyConnectionLayer({ storage: makeStorage() }).pipe(
      Layer.provide(fixture.layer),
    )

    const added = await runWithLayer(
      layer,
      Effect.flatMap(SpotifyConnection, (connection) =>
        playlistConnection(connection).append({ playlistId: 'pl-1', uris: [trackUri] }),
      ),
    )

    expect(added).toEqual({
      playlistId: 'pl-1',
      uris: [],
      snapshot: { playlistId: 'pl-1', uris: [trackUri] },
    })
    expect(fixture.requests.some((request) => request.method === 'POST')).toBe(false)
  })

  it('persists an ambiguous append block across connections and disconnect, and inspection alone does not clear it', async () => {
    const storage = makeStorage()

    const firstFixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url, method }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'GET')
          return Response.json(page([]))

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'POST')
          return Response.json({})

        return null
      },
    })

    const firstLayer = makeSpotifyConnectionLayer({ storage }).pipe(
      Layer.provide(firstFixture.layer),
    )

    const failure = await runWithLayer(
      firstLayer,
      Effect.flatMap(SpotifyConnection, (connection) =>
        Effect.flip(
          playlistConnection(connection).append({ playlistId: 'pl-1', uris: [trackUri] }),
        ),
      ),
    )

    expect(failure.writeOutcome).toBe('unknown')
    expect(failure.message).toContain('could not be confirmed')
    expect(storage.getItem(playlistWriteJournalKey('me', 'pl-1'))).not.toBeNull()

    const secondFixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url, method }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'GET')
          return Response.json(page([]))

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'POST')
          return Response.json({ snapshot_id: 'unexpected' })

        return null
      },
    })

    const secondLayer = makeSpotifyConnectionLayer({ storage }).pipe(
      Layer.provide(secondFixture.layer),
    )

    const blocked = await runWithLayer(
      secondLayer,
      Effect.gen(function* () {
        const connection = playlistConnection(yield* SpotifyConnection)

        const appendError = yield* Effect.flip(
          connection.append({ playlistId: 'pl-1', uris: [trackUri] }),
        )

        const inspected = yield* connection.inspect('pl-1')
        const disconnected = yield* (yield* SpotifyConnection).disconnect

        return { appendError, inspected, disconnected }
      }),
    )

    expect(blocked.appendError.writeOutcome).toBe('unknown')
    expect(blocked.appendError.message).toContain('blocked')
    expect(blocked.inspected.uris).toEqual([])
    expect(blocked.disconnected.connected).toBe(false)
    expect(storage.getItem(playlistWriteJournalKey('me', 'pl-1'))).not.toBeNull()
    expect(secondFixture.requests.some((request) => request.method === 'POST')).toBe(false)
    expect(
      secondFixture.requests.filter((request) => request.url.includes('/v1/playlists/pl-1/tracks'))
        .length,
    ).toBe(1)
  })

  it('keys the persistent journal to the exact Spotify account and playlist', async () => {
    const storage = makeStorage()
    const blockedKey = playlistWriteJournalKey('me', 'pl-1')

    storage.setItem(blockedKey, JSON.stringify({ version: 1, accountId: 'me', playlistId: 'pl-1' }))

    const fixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url, method }) => {
        if (url.pathname === '/v1/me') return Response.json({ ...profile, id: 'other' })

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'GET')
          return Response.json(page([]))

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'POST')
          return Response.json({ snapshot_id: 'snapshot-1' })

        return null
      },
    })

    const layer = makeSpotifyConnectionLayer({ storage }).pipe(Layer.provide(fixture.layer))

    const added = await runWithLayer(
      layer,
      Effect.flatMap(SpotifyConnection, (connection) =>
        playlistConnection(connection).append({ playlistId: 'pl-1', uris: [trackUri] }),
      ),
    )

    expect(added.uris).toEqual([trackUri])
    expect(storage.getItem(blockedKey)).not.toBeNull()
    expect(storage.getItem(playlistWriteJournalKey('other', 'pl-1'))).toBeNull()
  })

  it('clears the journal only for a definitive rejection or acknowledged success, then allows retry', async () => {
    const storage = makeStorage()
    let phase = 0

    const fixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url, method }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'GET')
          return Response.json(page([]))

        if (url.pathname === '/v1/playlists/pl-1/tracks' && method === 'POST') {
          if (phase === 0) {
            phase = 1

            return Response.json({ error: { status: 403, message: 'Forbidden' } }, { status: 403 })
          }

          return Response.json({ snapshot_id: 'snapshot-1' })
        }

        return null
      },
    })

    const layer = makeSpotifyConnectionLayer({ storage }).pipe(Layer.provide(fixture.layer))

    const result = await runWithLayer(
      layer,
      Effect.gen(function* () {
        const connection = playlistConnection(yield* SpotifyConnection)

        const rejected = yield* Effect.flip(
          connection.append({ playlistId: 'pl-1', uris: [trackUri] }),
        )

        const afterRejection = storage.getItem(playlistWriteJournalKey('me', 'pl-1'))
        const added = yield* connection.append({ playlistId: 'pl-1', uris: [trackUri] })

        return { rejected, afterRejection, added }
      }),
    )

    expect(result.rejected.writeOutcome).toBeUndefined()
    expect(result.rejected.message).toContain('did not allow changes')
    expect(result.afterRejection).toBeNull()
    expect(result.added.uris).toEqual([trackUri])
    expect(storage.getItem(playlistWriteJournalKey('me', 'pl-1'))).toBeNull()
  })

  it('refuses to write when browser storage is unavailable', async () => {
    const storage = makeStorage()

    storage.getItem = () => {
      throw new Error('Storage blocked')
    }

    const fixture = makeSpotifyBrowserFixture({
      devices: [],
      respond: ({ url }) => {
        if (url.pathname === '/v1/me') return Response.json(profile)

        return null
      },
    })

    const layer = makeSpotifyConnectionLayer({ storage }).pipe(Layer.provide(fixture.layer))

    const failure = await runWithLayer(
      layer,
      Effect.flatMap(SpotifyConnection, (connection) =>
        Effect.flip(
          playlistConnection(connection).append({ playlistId: 'pl-1', uris: [trackUri] }),
        ),
      ),
    )

    expect(failure.message).toContain('Browser storage is unavailable')
    expect(fixture.requests.some((request) => request.url.includes('/v1/playlists'))).toBe(false)
    expect(fixture.requests.some((request) => request.method === 'POST')).toBe(false)
  })

  it('rejects non-track URIs and empty updates without writing', async () => {
    const fixture = makeSpotifyBrowserFixture({ devices: [] })
    const layer = makeSpotifyConnectionLayer().pipe(Layer.provide(fixture.layer))

    const nonTrack = await runWithLayer(
      layer,
      Effect.flatMap(SpotifyConnection, (connection) =>
        Effect.flip(
          playlistConnection(connection).append({
            playlistId: 'pl-1',
            uris: ['spotify:track:valid', 'https://example.com/not-track'],
          }),
        ),
      ),
    )

    const empty = await runWithLayer(
      layer,
      Effect.flatMap(SpotifyConnection, (connection) =>
        Effect.flip(playlistConnection(connection).append({ playlistId: 'pl-1', uris: [] })),
      ),
    )

    expect(nonTrack.message).toContain('Only exact Spotify track links')
    expect(empty.message).toContain('Select at least one Spotify track')
    expect(fixture.requests).toEqual([])
  })
})
