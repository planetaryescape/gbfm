import { Component } from '@effect/ui'
import { HtmlServer } from '@effect/ui/html'
import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { Locator } from '@effect/ui/testing'
import { assert, it } from '@effect/vitest'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { Effect, Predicate, Schema } from 'effect'

import {
  ContentDetailPageMessage,
  ContentDetailPageNoDeps,
  SaveSpotlightProgress,
  SyncSpotlightProgress,
} from './detail'
import { publicMix, publicPage, PublicContentTestRoot } from './fixtures'

const parsed = Schema.decodeUnknownSync(RichContentDocument)(
  parseRichContent('Intro.\n\n## Chapter\n\n### Record\n\nA thought.').document,
)

const richContent = RichContentDocument.make({ ...parsed, layout: 'spotlight' })

const item = { ...publicMix, richContent }

const url = 'https://goosebumps.fm/editorial/night-mix'

for (const at of ['', '2.3', 'garbage', '0', '1.999', null]) {
  it.effect(`starts invalid spotlight URL position ${JSON.stringify(at)} at the intro`, () =>
    Effect.gen(function* () {
      const location = new URL(url)

      if (at !== null) location.searchParams.set('at', at)

      const s = yield* HtmlScene.make(
        ContentDetailPageNoDeps,
        { item, kind: 'editorial', url: location.href },
        { slots: (h) => ({ actions: h.text('') }) },
      )

      if (at !== null) {
        s.subscription(
          'RestoreSpotlight:"/editorial/night-mix"',
          ContentDetailPageMessage.RestoredSpotlight({
            progress: { path: '/editorial/night-mix', at: '1.1', seen: ['1.1'] },
          }),
        ).expectExact(SyncSpotlightProgress)
        assert.deepStrictEqual(s.pending[0]?.command.args, {
          url: location.href,
          progress: { path: '/editorial/night-mix', at: null, seen: ['1.1', 'intro'] },
        })
        s.resolve(SyncSpotlightProgress, Component.noop)
      }

      s.expect(Locator.text('Night Mix')).toExist()
      s.click('Start').expectExact(SaveSpotlightProgress)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        progress: {
          path: '/editorial/night-mix',
          at: '1',
          seen: at === null ? ['1'] : ['1.1', 'intro', '1'],
        },
      })
      s.resolve(SaveSpotlightProgress, Component.noop)
    }),
  )
}

for (const [at, next, seen] of [
  ['1', '1.1', ['intro', '1', '1.1']],
  ['1.1', 'end', ['intro', '1.1', 'end']],
  ['end', 'end', ['intro', 'end']],
] satisfies ReadonlyArray<readonly [string, string, ReadonlyArray<string>]>) {
  it.effect(`preserves valid spotlight URL position ${at} over stored progress`, () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(
        ContentDetailPageNoDeps,
        { item, kind: 'editorial', url: `${url}?at=${at}` },
        { slots: (h) => ({ actions: h.text('') }) },
      )

      s.subscription(
        'RestoreSpotlight:"/editorial/night-mix"',
        ContentDetailPageMessage.RestoredSpotlight({
          progress: { path: '/editorial/night-mix', at: null, seen: ['intro'] },
        }),
      )
        .expectExact(SyncSpotlightProgress)
        .resolve(SyncSpotlightProgress, Component.noop)
      s.subscription(
        'SpotlightKeyboard:',
        ContentDetailPageMessage.RequestedNextEntry(),
      ).expectExact(SaveSpotlightProgress)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        progress: { path: '/editorial/night-mix', at: next, seen },
      })
      s.resolve(SaveSpotlightProgress, Component.noop)
    }),
  )
}

it.effect(
  'normalizes restored spotlight progress idempotently before persisting the next step',
  () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(
        ContentDetailPageNoDeps,
        { item, kind: 'editorial', url },
        { slots: (h) => ({ actions: h.text('') }) },
      )

      const progress = {
        path: '/editorial/night-mix',
        at: '2.3',
        seen: ['intro', '1', '1.1', '2.3'],
      }

      for (let attempt = 0; attempt < 2; attempt++) {
        s.subscription(
          'RestoreSpotlight:"/editorial/night-mix"',
          ContentDetailPageMessage.RestoredSpotlight({ progress }),
        )
          .expectExact(SyncSpotlightProgress)
          .resolve(SyncSpotlightProgress, Component.noop)
      }

      s.expect(Locator.text('Night Mix')).toExist()
      s.click('Start').expectExact(SaveSpotlightProgress)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        progress: { path: '/editorial/night-mix', at: '1', seen: ['intro', '1', '1.1'] },
      })
      s.resolve(SaveSpotlightProgress, Component.noop)
    }),
)

it.effect('keeps a complete no-JavaScript editorial alongside the native stepped reader', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage('/editorial/night-mix', [item]),
    })

    assert.include(result.html, 'spotlight')
    assert.include(result.html, '<noscript>')
    assert.include(result.html, 'A thought.')
    assert.include(result.html, 'Night Mix')
  }),
)

it.effect(
  'owns progress locally, persists real positions and rejects a late stored-progress restore',
  () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(
        ContentDetailPageNoDeps,
        { item, kind: 'editorial', url },
        {
          slots: (h) => ({ actions: h.text('') }),
        },
      )

      s.click('Start')
        .expectExact(SaveSpotlightProgress)
        .resolve(SaveSpotlightProgress, Component.noop)
        .click(HtmlLocator.role('button', { name: 'Record' }))
        .expectExact(SaveSpotlightProgress)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        progress: { path: '/editorial/night-mix', at: '1.1', seen: ['1', '1.1'] },
      })
      s.resolve(SaveSpotlightProgress, Component.noop).subscription(
        'RestoreSpotlight:"/editorial/night-mix"',
        ContentDetailPageMessage.RestoredSpotlight({
          progress: { path: '/editorial/night-mix', at: '1', seen: ['1'] },
        }),
      )
      s.subscription(
        'SpotlightKeyboard:',
        ContentDetailPageMessage.RequestedNextEntry(),
      ).expectExact(SaveSpotlightProgress)
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        progress: { path: '/editorial/night-mix', at: 'end', seen: ['1', '1.1', 'end'] },
      })
      s.resolve(SaveSpotlightProgress, Component.noop)
    }),
)

it.effect(
  'returns to the introduction from a midway entry without discarding reading history',
  () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(
        ContentDetailPageNoDeps,
        { item, kind: 'editorial', url: `${url}?at=1.1` },
        { slots: (h) => ({ actions: h.text('') }) },
      )

      s.subscription(
        'RestoreSpotlight:"/editorial/night-mix"',
        ContentDetailPageMessage.RestoredSpotlight({
          progress: { path: '/editorial/night-mix', at: '1.1', seen: ['intro', '1', '1.1'] },
        }),
      )
        .expectExact(SyncSpotlightProgress)
        .resolve(SyncSpotlightProgress, Component.noop)

      s.expect(HtmlLocator.role('button', { name: 'Previous entry' })).toExist()
      s.click(HtmlLocator.role('button', { name: 'Back to start' })).expectExact(
        SaveSpotlightProgress,
      )
      assert.deepStrictEqual(s.pending[0]?.command.args, {
        progress: { path: '/editorial/night-mix', at: null, seen: ['intro', '1', '1.1'] },
      })
      s.resolve(SaveSpotlightProgress, Component.noop)
      s.expect(Locator.text('Start')).toExist()
    }),
)

for (const [label, props, expected] of [
  ['spotlight intro', { item, kind: 'editorial', url }, 0],
  ['spotlight chapter', { item, kind: 'editorial', url: `${url}?at=1` }, 0],
  ['spotlight moment', { item, kind: 'editorial', url: `${url}?at=1.1` }, 0],
  ['spotlight end', { item, kind: 'editorial', url: `${url}?at=end` }, 1],
  [
    'full article without spotlight',
    { item: publicMix, kind: 'mixes', url: 'https://goosebumps.fm/mixes/night-mix' },
    1,
  ],
] as const) {
  it.effect(`places the email updates invite only at the end of the ${label}`, () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(ContentDetailPageNoDeps, props, {
        slots: (h) => ({ actions: h.text('') }),
      })

      const invite = HtmlLocator.role('link', { name: 'Get email updates' })

      s.expect(invite).toHaveCount(expected)

      if (expected === 0) return

      const link = s.query(invite)

      if (!Predicate.isTagged(link, 'Element')) throw new Error('Expected the invite link')
      assert.strictEqual(link.attrs?.href, '/subscribe')
      assert.include(String(link.attrs?.class), 'min-h-11')
      s.expect(
        Locator.text('New mixes, notable drops, and occasional news. Free, no account needed.'),
      ).toExist()
    }),
  )
}
