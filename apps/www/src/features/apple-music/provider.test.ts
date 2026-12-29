import { Component, UiSchema } from '@effect/ui'
import { Html, HtmlServer } from '@effect/ui/html'
import { HtmlLocator } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { assert, it } from '@effect/vitest'
import { Deferred, Effect, Layer, Schema, Stream, SubscriptionRef } from 'effect'

import {
  AppleConnection,
  AppleMusicError,
  AppleOperation,
  emptyAppleSnapshot,
  type AppleSnapshot,
} from '../../apple-music/connection'
import { runWithLayer } from '../player/testing'
import { AppleActions } from './actions'
import { ApplePlaylist } from './playlist'
import { AppleProviderNoDeps, PerformApple } from './provider'
import { AppleStatus } from './status'

const source = 'https://music.apple.com/za/album/x/123?i=456'

const AppMessage = UiSchema.TaggedEnum({
  ChangedIdentity: {},
  Disabled: {},
  ChangedDocument: { documentId: Schema.String },
})

const App = Html.component({
  name: 'AppleTestApp',
  model: Schema.Struct({
    identity: Schema.String,
    enabled: Schema.Boolean,
    documentId: Schema.String,
  }),
  message: AppMessage,
}).make({
  init: () => ({ identity: 'guide', enabled: true, documentId: 'document-1' }),
  update: {
    ChangedIdentity: ($) => $.evolve({ identity: 'someone-else' }),
    Disabled: ($) => $.evolve({ enabled: false }),
    ChangedDocument: ($, { documentId }) => $.evolve({ documentId }),
  },
  view: (h, model) =>
    AppleProviderNoDeps(h, {
      props: model,
      view: () =>
        h.main.children(
          h.h1.children('An editorial'),
          AppleActions(h, { props: { url: source } }),
          ApplePlaylist(h, {
            key: model.documentId,
            props: { exportId: model.documentId, urls: [source], name: 'Reading list' },
          }),
          AppleStatus(h, {}),
        ),
    }),
})

const testLayer = (
  perform: AppleConnection['Service']['perform'],
  snapshots: Stream.Stream<AppleSnapshot> = Stream.succeed({
    ...emptyAppleSnapshot,
    ready: true,
    connected: true,
  }),
) =>
  Layer.merge(PerformApple.layer, TestHost.layer()).pipe(
    Layer.provideMerge(
      Layer.succeed(AppleConnection, {
        prepare: Effect.void,
        snapshots,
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

it('allows separate exports for two documents with the same playlist title', async () => {
  const exports: Array<string> = []
  await runWithLayer(
    testLayer((operation) =>
      Effect.sync(() => {
        if (AppleOperation.guards.CreatePlaylist(operation)) exports.push(operation.exportId)

        return 'Playlist created'
      }),
    ),
    Effect.gen(function* () {
      const root = yield* TestHost.mount(App, {})
      yield* TestHost.settle

      const exportButton = HtmlLocator.role('button', {
        name: 'Save 1 linked tracks as an Apple playlist',
      })

      Locator.fire(root.get(exportButton), 'click')
      yield* TestHost.settle
      root.send(AppMessage.ChangedDocument({ documentId: 'document-2' }))
      yield* TestHost.settle
      assert.isUndefined(root.get(exportButton).attrs?.disabled)
      Locator.fire(root.get(exportButton), 'click')
      yield* TestHost.settle
      root.send(AppMessage.ChangedDocument({ documentId: 'document-1' }))
      yield* TestHost.settle
      assert.isDefined(root.get(exportButton).attrs?.disabled)
      assert.deepStrictEqual(exports, ['document-1', 'document-2'])
    }),
  )
})

it('does not resurrect a dismissed error on ordinary playback snapshots', async () => {
  const initial = { ...emptyAppleSnapshot, ready: true, connected: true }
  const state = await Effect.runPromise(SubscriptionRef.make(initial))
  const notice = 'Press Play again to allow browser audio.'
  await runWithLayer(
    testLayer(() => Effect.succeed(''), SubscriptionRef.changes(state)),
    Effect.gen(function* () {
      const root = yield* TestHost.mount(App, {})
      yield* TestHost.settle
      yield* SubscriptionRef.set(state, { ...initial, error: notice, errorSequence: 1 })
      yield* TestHost.settle
      assert.include(root.text(), notice)
      Locator.fire(
        root.get(HtmlLocator.role('button', { name: 'Dismiss Apple Music notice' })),
        'click',
      )
      yield* TestHost.settle
      yield* SubscriptionRef.set(state, {
        ...initial,
        error: notice,
        errorSequence: 1,
        canSkip: true,
      })
      yield* TestHost.settle
      assert.notInclude(root.text(), notice)
      yield* SubscriptionRef.set(state, { ...initial, error: notice, errorSequence: 2 })
      yield* TestHost.settle
      assert.include(root.text(), notice)
    }),
  )
})

it('keeps Apple setup, tokens and playback out of server-rendered HTML', async () => {
  const html = await yieldHtml()
  assert.notInclude(html, 'Music-User-Token')
  assert.notInclude(html, 'developerToken')
})

it('hides the previous listener status and export controls when identity changes', async () => {
  await runWithLayer(
    testLayer(
      () => Effect.never,
      Stream.succeed({
        ...emptyAppleSnapshot,
        ready: true,
        connected: true,
        currentId: '456',
        trackName: 'Previous listener track',
      }),
    ),
    Effect.gen(function* () {
      const root = yield* TestHost.mount(App, {})
      yield* TestHost.settle
      assert.include(root.text(), 'Previous listener track')
      root.send(AppMessage.ChangedIdentity())
      yield* TestHost.settle
      assert.notInclude(root.text(), 'Previous listener track')
      assert.notInclude(root.text(), 'Save 1 linked tracks')
    }),
  )
})

it('allows retry after preflight failure but blocks retry after an unconfirmed playlist write', async () => {
  let submitted = false
  await runWithLayer(
    testLayer(() =>
      Effect.fail(
        submitted
          ? new AppleMusicError({ message: 'Write not confirmed', writeOutcome: 'unknown' })
          : new AppleMusicError({ message: 'Catalogue unavailable' }),
      ),
    ),
    Effect.gen(function* () {
      const root = yield* TestHost.mount(App, {})
      yield* TestHost.settle

      const exportButton = HtmlLocator.role('button', {
        name: 'Save 1 linked tracks as an Apple playlist',
      })

      Locator.fire(root.get(exportButton), 'click')
      yield* TestHost.settle
      assert.include(root.text(), 'Catalogue unavailable')
      assert.isUndefined(root.get(exportButton).attrs?.disabled)
      submitted = true
      Locator.fire(root.get(exportButton), 'click')
      yield* TestHost.settle
      assert.include(root.text(), 'Write not confirmed')
      assert.isDefined(root.get(exportButton).attrs?.disabled)
    }),
  )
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
