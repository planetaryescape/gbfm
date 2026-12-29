import { Component, UiSchema } from '@effect/ui'
import { Html, HtmlServer } from '@effect/ui/html'
import { HtmlLocator } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { assert, it } from '@effect/vitest'
import { Deferred, Effect, Layer, Schema, Stream } from 'effect'

import { AppleConnection, AppleOperation, emptyAppleSnapshot } from '../../apple-music/connection'
import { runWithLayer } from '../player/testing'
import { AppleActions } from './actions'
import { ApplePlaylist } from './playlist'
import { AppleProviderNoDeps, PerformApple } from './provider'
import { AppleStatus } from './status'

const source = 'https://music.apple.com/za/album/x/123?i=456'

const AppMessage = UiSchema.TaggedEnum({ ChangedIdentity: {}, Disabled: {} })

const App = Html.component({
  name: 'AppleTestApp',
  model: Schema.Struct({ identity: Schema.String, enabled: Schema.Boolean }),
  message: AppMessage,
}).make({
  init: () => ({ identity: 'guide', enabled: true }),
  update: {
    ChangedIdentity: ($) => $.evolve({ identity: 'someone-else' }),
    Disabled: ($) => $.evolve({ enabled: false }),
  },
  view: (h, model) =>
    AppleProviderNoDeps(h, {
      props: model,
      view: () =>
        h.main.children(
          h.h1.children('An editorial'),
          AppleActions(h, { props: { url: source } }),
          ApplePlaylist(h, { props: { urls: [source], name: 'Reading list' } }),
          AppleStatus(h, {}),
        ),
    }),
})

const testLayer = (perform: AppleConnection['Service']['perform']) =>
  Layer.merge(PerformApple.layer, TestHost.layer()).pipe(
    Layer.provideMerge(
      Layer.succeed(AppleConnection, {
        prepare: Effect.void,
        snapshots: Stream.succeed({ ...emptyAppleSnapshot, ready: true, connected: true }),
        perform,
      }),
    ),
  )

it('shares one Apple operation across cards and exports a private reading playlist only once per session', async () => {
  const actions: Array<string> = []
  await runWithLayer(
    testLayer((input) =>
      Effect.sync(() => {
        actions.push(input._tag)

        return AppleOperation.guards.CreatePlaylist(input)
          ? 'Playlist created'
          : 'Added to Apple library'
      }),
    ),
    Effect.gen(function* () {
      const root = yield* TestHost.mount(App, {})
      yield* TestHost.settle
      Locator.fire(root.get(HtmlLocator.role('button', { name: 'Save' })), 'click')
      yield* TestHost.settle
      assert.include(root.text(), 'Added to Apple library')
      Locator.fire(
        root.get(HtmlLocator.role('button', { name: 'Save 1 linked tracks as an Apple playlist' })),
        'click',
      )
      yield* TestHost.settle
      assert.include(root.text(), 'Playlist created')

      const exportButton = root.get(
        HtmlLocator.role('button', {
          name: 'Save 1 linked tracks as an Apple playlist',
        }),
      )

      assert.isDefined(exportButton.attrs?.disabled)
      assert.deepStrictEqual(actions, ['Save', 'CreatePlaylist'])
    }),
  )
})

it('rejects a late result from the previous GBFM identity and disconnects its Apple session', async () => {
  const gate = Deferred.makeUnsafe<string>()
  const actions: Array<string> = []
  await runWithLayer(
    testLayer((input) => {
      actions.push(input._tag)

      return AppleOperation.guards.Save(input) ? Deferred.await(gate) : Effect.succeed('')
    }),
    Effect.gen(function* () {
      const root = yield* TestHost.mount(App, {})
      yield* TestHost.settle
      Locator.fire(root.get(HtmlLocator.role('button', { name: 'Save' })), 'click')
      yield* TestHost.settle
      root.send(AppMessage.ChangedIdentity())
      yield* TestHost.settle
      yield* Deferred.succeed(gate, 'PRIVATE: previous account')
      yield* TestHost.settle
      assert.notInclude(root.text(), 'PRIVATE')
      assert.include(actions, 'Disconnect')
    }),
  )
})

it('keeps Apple setup, tokens and playback out of server-rendered HTML', async () => {
  const html = await yieldHtml()
  assert.notInclude(html, 'Music-User-Token')
  assert.notInclude(html, 'developerToken')
})

const yieldHtml = () =>
  Effect.runPromise(
    HtmlServer.renderToHtml(
      App.pipe(
        Component.provide(
          PerformApple.layer.pipe(
            Layer.provideMerge(
              Layer.succeed(AppleConnection, {
                prepare: Effect.die('Server rendering must not prepare Apple Music'),
                snapshots: Stream.empty,
                perform: () => Effect.die('Server rendering must not call Apple Music'),
              }),
            ),
          ),
        ),
      ),
      {},
    ).pipe(Effect.map(({ html }) => html)),
  )
