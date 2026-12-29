import { HtmlServer } from '@effect/ui/html'
import { assert, it } from '@effect/vitest'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { Effect } from 'effect'

import { publicMix, publicPage, PublicContentTestRoot } from './fixtures'

const item = {
  ...publicMix,
  richContent: RichContentDocument.make({ version: 1, blocks: [], canvas: 'boneless' }),
}

it.effect('provides home, editorial and text exits from the listening map', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage('/editorial/night-mix', [item]),
    })

    assert.include(result.html, 'Listening map navigation')
    assert.include(result.html, 'href="/"')
    assert.include(result.html, 'href="/editorial"')
    assert.include(result.html, 'href="/editorial/night-mix?layout=text"')
    assert.include(result.html, 'Read as text')
  }),
)

it.effect('provides a return to the map from the text presentation', () =>
  Effect.gen(function* () {
    const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
      document: publicPage('/editorial/night-mix?layout=text', [item]),
    })

    assert.include(result.html, 'Explore map')
    assert.include(result.html, 'href="/editorial/night-mix"')
    assert.notInclude(result.html, 'Listening map navigation')
  }),
)
