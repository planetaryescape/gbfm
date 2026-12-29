import { HtmlServer } from '@effect/ui/html'
import { assert, it } from '@effect/vitest'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { Effect, Schema } from 'effect'

import { publicMix, publicPage, PublicContentTestRoot } from '../content/fixtures'

const richContent = Schema.decodeUnknownSync(RichContentDocument)(
  parseRichContent('::canvas{name="boneless"}\n\nThe original listening notes.').document,
)

const item = { ...publicMix, richContent }

const path = '/editorial/night-mix'

it.effect('renders a known canvas with a text link and complete no-JavaScript fallback', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage(path, [item]),
    })

    assert.include(result.html, 'listening-canvas')
    assert.include(result.html, 'href="?layout=text"')
    assert.include(result.html, '<noscript>')
    assert.include(result.html, 'The original listening notes.')
    assert.include(result.html, 'Night Mix')
  }),
)

it.effect('lets readers choose the original article instead of the canvas', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage(`${path}?layout=text`, [
        { ...item, richContent: { ...richContent, layout: 'spotlight' } },
      ]),
    })

    assert.notInclude(result.html, 'listening-canvas')
    assert.notInclude(result.html, 'spotlight-detail')
    assert.include(result.html, 'The original listening notes.')
    assert.include(result.html, 'Night Mix')
  }),
)

it.effect('falls back to the article for unknown canvas names', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage(path, [
        { ...item, richContent: { ...richContent, canvas: 'unknown-canvas' } },
      ]),
    })

    assert.notInclude(result.html, 'listening-canvas')
    assert.include(result.html, 'The original listening notes.')
  }),
)

it.effect('does not activate an editorial canvas for other content kinds', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage('/mixes/night-mix', [item]),
    })

    assert.notInclude(result.html, 'listening-canvas')
    assert.include(result.html, 'The original listening notes.')
  }),
)
