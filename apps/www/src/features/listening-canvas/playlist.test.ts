import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { HtmlLocator } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { Effect, Layer, Predicate, Schema, Stream } from 'effect'
import { describe, expect, it } from 'vitest'

import { AppleConnection, emptyAppleSnapshot } from '../../apple-music/connection'
import type { AppleOperation } from '../../apple-music/connection'
import { SpotifyConnection, SpotifyConnectionError } from '../../spotify/connection'
import { AppleProviderNoDeps, PerformApple } from '../apple-music/provider'
import { runWithLayer } from '../player/testing'
import { PerformSpotify, ReadSpotifyStatus } from '../spotify/commands'
import { SpotifyProvider } from '../spotify/provider'
import type { CanvasPlaylistTrack } from './contracts'
import { CanvasPlaylist } from './playlist'

const firstUri = 'spotify:track:1111111111111111111111'

const secondUri = 'spotify:track:2222222222222222222222'

const tracks: ReadonlyArray<CanvasPlaylistTrack> = [
  {
    id: '01',
    title: 'First',
    artist: 'Artist A',
    spotify: 'https://open.spotify.com/track/1111111111111111111111',
    apple: 'https://music.apple.com/za/album/first/123?i=456',
  },
  {
    id: '03',
    title: 'Second',
    artist: 'Artist B',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
    apple: 'https://music.apple.com/za/album/second/789',
  },
  {
    id: '06',
    title: 'Third',
    artist: 'Artist C',
    spotify: 'https://open.spotify.com/track/3333333333333333333333',
  },
]

const AppMessage = UiSchema.TaggedEnum({
  ChangedSelection: { ids: Schema.Array(Schema.String) },
})

const Probe = Html.component({
  name: 'CanvasPlaylistTestProbe',
  props: Schema.Struct({ initialSelected: Schema.Array(Schema.String) }),
  model: Schema.Struct({ selectedIds: Schema.Array(Schema.String) }),
  message: AppMessage,
  reads: { spotify: SpotifyProvider },
}).make({
  init: ({ props }) => ({ selectedIds: [...props.initialSelected] }),
  update: { ChangedSelection: ($, { ids }) => $.evolve({ selectedIds: [...ids] }) },
  view: (h, model) =>
    CanvasPlaylist(h, {
      props: {
        name: 'boneless',
        identity: 'listener',
        contentId: 'post-1',
        title: 'Boneless',
        mediaBase: '/canvas-media',
        open: true,
        selectedIds: model.selectedIds,
        tracks,
        spotifyInteractive: h.reads.spotify.interactive,
        spotifyIdentity: h.reads.spotify.identity,
        spotifyRevision: h.reads.spotify.revision,
      },
      onEmit: {
        ChangedSelection: ({ ids }) => AppMessage.ChangedSelection({ ids }),
      },
    }),
})

const App = Html.component({
  name: 'CanvasPlaylistTestApp',
  props: Schema.Struct({ initialSelected: Schema.Array(Schema.String) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    SpotifyProvider(h, {
      props: { identity: 'listener' },
      view: () => Probe(h, { props: { initialSelected: h.props.initialSelected } }),
    }),
})

const AppleApp = Html.component({
  name: 'CanvasPlaylistAppleTestApp',
  props: Schema.Struct({ initialSelected: Schema.Array(Schema.String) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    AppleProviderNoDeps(h, {
      props: { identity: 'listener', enabled: true },
      view: () =>
        SpotifyProvider(h, {
          props: { identity: 'listener' },
          view: () =>
            Probe(h, {
              props: { initialSelected: h.props.initialSelected },
              key: 'probe',
            }),
        }),
    }),
})

const service = (
  overrides: Partial<SpotifyConnection['Service']> = {},
): SpotifyConnection['Service'] => ({
  status: Effect.succeed({ connected: true, name: 'Listener' }),
  connect: Effect.void,
  disconnect: Effect.succeed({ connected: false, name: '' }),
  completeCallback: Effect.void,
  playback: () => Effect.succeed(''),
  ...overrides,
})

const layers = (connection: SpotifyConnection['Service']) =>
  Layer.merge(
    TestHost.layer(),
    Layer.merge(ReadSpotifyStatus.layer, PerformSpotify.layer).pipe(
      Layer.provide(Layer.succeed(SpotifyConnection, connection)),
    ),
  )

const appleLayers = (
  connection: SpotifyConnection['Service'],
  perform: AppleConnection['Service']['perform'],
) =>
  Layer.mergeAll(layers(connection), PerformApple.layer).pipe(
    Layer.provideMerge(
      Layer.succeed(AppleConnection, {
        prepare: Effect.void,
        perform,
        snapshots: Stream.succeed({
          ...emptyAppleSnapshot,
          ready: true,
          connected: true,
        }),
      }),
    ),
  )

const button = (name: string) => HtmlLocator.role('button', { name })

const makeStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial))

  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
}

const withStorage = <A, E, R>(
  storage: ReturnType<typeof makeStorage>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })

      return previous
    }),
    () => effect,
    (previous) =>
      Effect.sync(() => {
        if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
        else Reflect.deleteProperty(globalThis, 'localStorage')
      }),
  )

describe('canvas playlist panel', () => {
  it('preserves local order and emits removals and whole-walk additions', async () => {
    await runWithLayer(
      layers(service()),
      Effect.gen(function* () {
        const root = yield* TestHost.mount(App, { initialSelected: ['03', '01'] })

        yield* TestHost.settle

        expect(root.text()).not.toContain('Apple Music playlist')
        expect(root.text()).toContain('Copy for Spotify')

        Locator.fire(root.get(Locator.attr('aria-label', 'Remove Second')), 'click')
        yield* TestHost.settle

        expect(root.query(Locator.attr('aria-label', 'Remove Second'))).toBeUndefined()
        expect(root.query(Locator.attr('aria-label', 'Remove First'))).toBeDefined()

        Locator.fire(root.get(button('Add the whole walk')), 'click')
        yield* TestHost.settle

        expect(root.query(Locator.attr('aria-label', 'Remove First'))).toBeDefined()
        expect(root.query(Locator.attr('aria-label', 'Remove Second'))).toBeDefined()
        expect(root.query(Locator.attr('aria-label', 'Remove Third'))).toBeDefined()
        expect(root.query(button('Add the whole walk'))).toBeUndefined()
      }),
    )
  })

  it('connects Spotify, chooses a playlist, checks it and appends only missing tracks on click', async () => {
    let connected = false
    const listed: Array<number> = []
    const inspected: Array<string> = []

    const appended: Array<{ readonly playlistId: string; readonly uris: ReadonlyArray<string> }> =
      []

    const connection = service({
      status: Effect.sync(() => ({
        connected,
        name: connected ? 'Listener' : '',
      })),
      connect: Effect.sync(() => {
        connected = true
      }),
      playlists: {
        list: Effect.sync(() => {
          listed.push(listed.length + 1)

          return [
            {
              id: 'pl-1',
              name: 'Road',
              ownerName: 'Listener',
              trackCount: 2,
              collaborative: false,
              owned: true,
            },
          ]
        }),
        inspect: (playlistId) =>
          Effect.sync(() => {
            inspected.push(playlistId)

            return { playlistId, uris: [firstUri] }
          }),
        append: (input) =>
          Effect.sync(() => {
            appended.push({ playlistId: input.playlistId, uris: [...input.uris] })

            return { playlistId: input.playlistId, uris: [...input.uris] }
          }),
      },
    })

    await runWithLayer(
      layers(connection),
      Effect.gen(function* () {
        const root = yield* TestHost.mount(App, { initialSelected: ['01', '03'] })

        yield* TestHost.settle

        expect(root.text()).toContain('Connect Spotify')
        Locator.fire(root.get(button('Connect Spotify')), 'click')
        yield* TestHost.settle

        expect(connected).toBe(true)
        expect(root.text()).toContain('Connected as Listener.')
        expect(root.query(button('Connect Spotify'))).toBeUndefined()

        Locator.fire(root.get(button('Choose a playlist')), 'click')
        yield* TestHost.settle

        expect(listed).toHaveLength(1)
        expect(root.text()).toContain('Road (2 tracks)')

        Locator.fire(root.get(Locator.tag('select')), 'change', { value: 'pl-1' })
        yield* TestHost.settle

        expect(inspected).toEqual(['pl-1'])
        expect(root.text()).toContain('1 track missing from Road:')
        expect(root.text()).toContain('Second')
        expect(appended).toEqual([])

        Locator.fire(root.get(button('Add 1 track to playlist')), 'click')
        yield* TestHost.settle

        expect(appended).toEqual([{ playlistId: 'pl-1', uris: [secondUri] }])
        expect(root.text()).toContain('Added 1 track to your Spotify playlist.')
        expect(root.text()).toContain(
          'All 2 tracks selected with Spotify links are already in Road.',
        )
        expect(root.query(button('Add 1 track to playlist'))).toBeUndefined()
      }),
    )
  })

  it('restores an explicit saved target for the signed-in user and content', async () => {
    const storage = makeStorage({
      'gbfm:canvas:boneless:post-1:listener:target': JSON.stringify({
        provider: 'spotify',
        playlistId: 'pl-saved',
        name: 'Saved road',
      }),
    })

    await runWithLayer(
      layers(service()),
      withStorage(
        storage,
        Effect.gen(function* () {
          const root = yield* TestHost.mount(App, { initialSelected: ['01'] })

          yield* TestHost.settle

          expect(root.text()).toContain('Playlist: Saved road')
          expect(root.query(button('Check playlist'))).toBeDefined()
        }),
      ),
    )
  })

  it('locks a target after an unconfirmed append and does not retry it', async () => {
    let appendCalls = 0

    const connection = service({
      playlists: {
        list: Effect.succeed([
          {
            id: 'pl-1',
            name: 'Road',
            ownerName: 'Listener',
            trackCount: 1,
            collaborative: false,
            owned: true,
          },
        ]),
        inspect: (playlistId) => Effect.succeed({ playlistId, uris: [] }),
        append: () =>
          Effect.sync(() => {
            appendCalls += 1
          }).pipe(
            Effect.andThen(
              Effect.fail(
                new SpotifyConnectionError({
                  message:
                    'Playlist update could not be confirmed. Check the playlist in Spotify before trying again.',
                  writeOutcome: 'unknown',
                }),
              ),
            ),
          ),
      },
    })

    await runWithLayer(
      layers(connection),
      Effect.gen(function* () {
        const root = yield* TestHost.mount(App, { initialSelected: ['01'] })

        yield* TestHost.settle
        Locator.fire(root.get(button('Choose a playlist')), 'click')
        yield* TestHost.settle
        Locator.fire(root.get(Locator.tag('select')), 'change', { value: 'pl-1' })
        yield* TestHost.settle

        Locator.fire(root.get(button('Add 1 track to playlist')), 'click')
        yield* TestHost.settle

        expect(appendCalls).toBe(1)
        expect(root.text()).toContain('A previous playlist update could not be confirmed.')
        expect(root.query(button('Add 1 track to playlist'))).toBeUndefined()

        Locator.fire(root.get(button('Add the whole walk')), 'click')
        yield* TestHost.settle

        expect(appendCalls).toBe(1)
        expect(root.query(button('Add 1 track to playlist'))).toBeUndefined()
      }),
    )
  })

  it('allows retrying a definite playlist rejection because no write was confirmed', async () => {
    let appendCalls = 0

    const connection = service({
      playlists: {
        list: Effect.succeed([
          {
            id: 'pl-1',
            name: 'Road',
            ownerName: 'Listener',
            trackCount: 1,
            collaborative: false,
            owned: true,
          },
        ]),
        inspect: (playlistId) => Effect.succeed({ playlistId, uris: [] }),
        append: () => {
          appendCalls += 1

          return Effect.fail(
            new SpotifyConnectionError({
              message: 'Spotify rejected this playlist update. No tracks were added.',
            }),
          )
        },
      },
    })

    await runWithLayer(
      layers(connection),
      Effect.gen(function* () {
        const root = yield* TestHost.mount(App, { initialSelected: ['01'] })

        yield* TestHost.settle
        Locator.fire(root.get(button('Choose a playlist')), 'click')
        yield* TestHost.settle
        Locator.fire(root.get(Locator.tag('select')), 'change', { value: 'pl-1' })
        yield* TestHost.settle

        Locator.fire(root.get(button('Add 1 track to playlist')), 'click')
        yield* TestHost.settle
        expect(appendCalls).toBe(1)
        expect(root.text()).toContain('Spotify rejected this playlist update.')

        Locator.fire(root.get(button('Add 1 track to playlist')), 'click')
        yield* TestHost.settle
        expect(appendCalls).toBe(2)
      }),
    )
  })

  it('creates a new Apple playlist only from exact song links in the shared selection', async () => {
    const performed: Array<AppleOperation> = []

    await runWithLayer(
      appleLayers(
        service({
          playlists: {
            list: Effect.succeed([]),
            inspect: (playlistId) => Effect.succeed({ playlistId, uris: [] }),
            append: (input) => Effect.succeed({ playlistId: input.playlistId, uris: [] }),
          },
        }),
        (operation) =>
          Effect.sync(() => {
            performed.push(operation)

            return 'Playlist created'
          }),
      ),
      Effect.gen(function* () {
        const root = yield* TestHost.mount(AppleApp, { initialSelected: ['01', '03'] })

        yield* TestHost.settle

        expect(root.text()).toContain('Apple Music playlist')
        expect(root.text()).toContain(
          'This creates a new private playlist from exact Apple song links only.',
        )
        expect(root.text()).toContain('1 of 2 tracks selected have exact Apple Music song links')
        expect(root.query(button('Save 1 linked tracks as an Apple playlist'))).toBeDefined()

        Locator.fire(root.get(button('Save 1 linked tracks as an Apple playlist')), 'click')
        yield* TestHost.settle

        const [operation] = performed

        if (!operation || !Predicate.isTagged(operation, 'CreatePlaylist'))
          throw new Error('Expected an Apple playlist creation')

        expect(operation.exportId).toBe('post-1')
        expect(operation.name).toBe('Boneless')
        expect(operation.urls).toEqual(['https://music.apple.com/za/album/first/123?i=456'])
      }),
    )
  })
})
