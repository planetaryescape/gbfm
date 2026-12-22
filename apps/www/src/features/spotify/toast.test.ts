import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { HtmlLocator } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { assert, it } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { TestClock } from 'effect/testing'

import { SpotifyConnection, SpotifyConnectionError } from '../../spotify/connection'
import { runWithLayer } from '../player/testing'
import { SpotifyActions } from './actions'
import { PerformSpotify, ReadSpotifyStatus } from './commands'
import { SpotifyProvider } from './provider'
import { SpotifyToast } from './toast'

const url = 'https://open.spotify.com/track/1234567890123456789012'

const AppMessage = UiSchema.TaggedEnum({ ChangedIdentity: { identity: Schema.String } })

const App = Html.component({
  name: 'SpotifyToastTestApp',
  model: Schema.Struct({ identity: Schema.String }),
  message: AppMessage,
}).make({
  init: () => ({ identity: 'listener-a' }),
  update: ($, message) => $.evolve({ identity: message.identity }),
  view: (h, model) =>
    SpotifyProvider(h, {
      props: { identity: model.identity },
      view: () =>
        h.main.children(
          SpotifyActions(h, { key: model.identity, props: { url, reading: true } }),
          SpotifyToast(h, {}),
        ),
    }),
})

const layers = (playback: SpotifyConnection['Service']['playback']) =>
  Layer.mergeAll(ReadSpotifyStatus.layer, PerformSpotify.layer).pipe(
    Layer.provide(
      Layer.succeed(SpotifyConnection, {
        status: Effect.succeed({ connected: true, name: 'Listener' }),
        connect: Effect.void,
        disconnect: Effect.succeed({ connected: false, name: '' }),
        completeCallback: Effect.void,
        playback,
      }),
    ),
    Layer.merge(TestHost.layer()),
    Layer.merge(TestClock.layer()),
  )

const status = Locator.attr('data-spotify-toast-region', 'status')

const alert = Locator.attr('data-spotify-toast', 'failed')

const queue = HtmlLocator.role('button', { name: 'Queue' })

const mount = Effect.gen(function* () {
  const root = yield* TestHost.mount(App, {})
  yield* TestHost.settle

  return root
})

it('announces a success in the polite region, leaves the card untouched and dismisses itself', async () => {
  await runWithLayer(
    layers(() => Effect.succeed('Added 3 tracks to your Spotify queue.')),
    Effect.gen(function* () {
      const root = yield* mount
      const card = Locator.attr('class', 'spotlight-actions not-prose')
      assert.isUndefined(root.query(Locator.inside(card, Locator.tag('p'))))
      assert.isUndefined(root.query(Locator.inside(status, Locator.tag('div'))))
      Locator.fire(root.get(queue), 'click')
      yield* TestHost.settle
      assert.isDefined(
        root.query(Locator.inside(status, Locator.text('Added 3 tracks to your Spotify queue.'))),
      )
      assert.isUndefined(root.query(alert))
      assert.isUndefined(root.query(Locator.inside(card, Locator.tag('p'))))
      assert.isUndefined(root.query(Locator.inside(card, HtmlLocator.role('status'))))
      yield* TestClock.adjust('5 seconds')
      yield* TestHost.settle
      assert.isDefined(root.query(Locator.inside(status, Locator.tag('div'))))
      yield* TestClock.adjust('2 seconds')
      yield* TestHost.settle
      assert.isUndefined(root.query(Locator.inside(status, Locator.tag('div'))))
    }),
  )
})

it('reports a typed failure in the alert region and keeps it longer', async () => {
  await runWithLayer(
    layers(() =>
      Effect.fail(new SpotifyConnectionError({ message: 'Spotify could not do that.' })),
    ),
    Effect.gen(function* () {
      const root = yield* mount
      Locator.fire(root.get(queue), 'click')
      yield* TestHost.settle
      assert.isDefined(
        root.query(Locator.inside(alert, Locator.text('Spotify could not do that.'))),
      )
      assert.isUndefined(root.query(Locator.inside(status, Locator.tag('div'))))
      yield* TestClock.adjust('7 seconds')
      yield* TestHost.settle
      assert.isDefined(root.query(alert))
      yield* TestClock.adjust('4 seconds')
      yield* TestHost.settle
      assert.isUndefined(root.query(alert))
    }),
  )
})

it('keeps reload recovery visible until dismissed and does not time it out', async () => {
  await runWithLayer(
    layers(() =>
      Effect.fail(
        new SpotifyConnectionError({ message: 'Spotify could not load.', recovery: 'reload' }),
      ),
    ),
    Effect.gen(function* () {
      const root = yield* mount
      Locator.fire(root.get(queue), 'click')
      yield* TestHost.settle
      assert.isDefined(
        root.query(
          Locator.inside(alert, HtmlLocator.role('button', { name: 'Reload page for Spotify' })),
        ),
      )
      yield* TestClock.adjust('1 minute')
      yield* TestHost.settle
      assert.isDefined(root.query(alert))
      Locator.fire(
        root.get(HtmlLocator.role('button', { name: 'Dismiss Spotify notice' })),
        'click',
      )
      yield* TestHost.settle
      assert.isUndefined(root.query(alert))
    }),
  )
})

it('replaces the previous toast when the next action starts and drops it on identity change', async () => {
  let call = 0

  await runWithLayer(
    layers(() => Effect.succeed(`result ${++call}`)),
    Effect.gen(function* () {
      const root = yield* mount
      Locator.fire(root.get(queue), 'click')
      yield* TestHost.settle
      assert.isDefined(root.query(Locator.inside(status, Locator.text('result 1'))))
      yield* TestClock.adjust('4 seconds')
      Locator.fire(root.get(queue), 'click')
      yield* TestHost.settle
      assert.isUndefined(root.query(Locator.inside(status, Locator.text('result 1'))))
      assert.isDefined(root.query(Locator.inside(status, Locator.text('result 2'))))
      yield* TestClock.adjust('3 seconds')
      yield* TestHost.settle
      assert.isDefined(root.query(Locator.inside(status, Locator.text('result 2'))))
      root.send(AppMessage.ChangedIdentity({ identity: 'listener-b' }))
      yield* TestHost.settle
      assert.isUndefined(root.query(Locator.inside(status, Locator.tag('div'))))
    }),
  )
})

it('renders an Open in Spotify link when playback returns a handoff URL', async () => {
  await runWithLayer(
    layers(() =>
      Effect.succeed({
        notice: 'No active Spotify device. Open Spotify to play this.',
        openUrl: url,
      }),
    ),
    Effect.gen(function* () {
      const root = yield* mount
      Locator.fire(root.get(HtmlLocator.role('button', { name: 'Play' })), 'click')
      yield* TestHost.settle

      const link = root.query(
        Locator.inside(status, HtmlLocator.role('link', { name: 'Open in Spotify' })),
      )

      assert.isDefined(link)
    }),
  )
})

it('renders browser Spotify controls when playback starts in the browser', async () => {
  await runWithLayer(
    layers(() =>
      Effect.succeed({
        notice: 'Playing in this browser.',
        browser: {
          ready: true,
          deviceId: 'browser-1',
          paused: false,
          trackName: 'Blue in Green',
          artistName: 'Miles Davis',
        },
      }),
    ),
    Effect.gen(function* () {
      const root = yield* mount
      Locator.fire(root.get(HtmlLocator.role('button', { name: 'Play' })), 'click')
      yield* TestHost.settle
      const bar = root.query(Locator.attr('data-spotify-browser-player', 'ready'))
      assert.isDefined(bar)
      assert.isDefined(root.query(Locator.text('Blue in Green, Miles Davis')))
    }),
  )
})
