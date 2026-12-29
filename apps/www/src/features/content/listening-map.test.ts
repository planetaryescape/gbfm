import { HtmlServer } from '@effect/ui/html'
import { assert, it } from '@effect/vitest'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { Effect } from 'effect'

import { contentItems } from '../../server/page-data/shared'
import { publicMix, publicPage, PublicContentTestRoot } from './fixtures'

const item = {
  ...publicMix,
  richContent: RichContentDocument.make({ version: 1, blocks: [], canvas: 'boneless' }),
}

it.effect(
  'links a draft listening map from the editorial summary list without needing its body',
  () =>
    Effect.gen(function* () {
      const items = contentItems(
        {
          data: [
            {
              id: 'fixture-map',
              slug: 'fixture-map',
              title: 'Fixture listening map',
              draft: true,
              canvas: 'boneless',
            },
          ],
        },
        '/editorial',
      )

      const result = yield* HtmlServer.renderToHtml(PublicContentTestRoot, {
        document: publicPage('/editorial', items),
      })

      assert.include(result.html, 'href="/editorial/fixture-map"')
      assert.include(result.html, 'Fixture listening map')
      assert.include(result.html, 'Listening map')
      assert.include(result.html, 'Draft')
      assert.strictEqual(items[0]?.richContent, null)
      assert.strictEqual(items[0]?.content, '')
    }),
)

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
