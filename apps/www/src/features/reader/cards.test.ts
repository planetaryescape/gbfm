import { Html, HtmlServer } from '@effect/ui/html'
import { MicroPostScreenResponse, type MicroPostScreenPost } from '@gbfm/api/post'
import type { RichContentBlock, RichContentInline } from '@gbfm/rich-content/schema'
import { Data, Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { element, findAll, first, hasClass } from '../../ui/ssr-html.test-support'
import { QuoteCard } from './cards'
import { screen } from './fixtures.test-support'

const Block = Data.taggedEnum<RichContentBlock>()

const Inline = Data.taggedEnum<RichContentInline>()

const QuoteFixture = Html.component({
  name: 'QuoteFixture',
  props: MicroPostScreenResponse.fields.post,
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => QuoteCard(h, h.props),
})

const render = (post: MicroPostScreenPost) =>
  Effect.runPromise(
    HtmlServer.renderToHtml(QuoteFixture, post).pipe(Effect.map(({ html }) => html)),
  )

describe('QuoteCard', () => {
  it('renders resolved music and separate quote, profile and content links', async () => {
    const post = Schema.decodeUnknownSync(MicroPostScreenResponse.fields.post)({
      ...screen('quoted note').post,
      content: '::album{id="album-1" tracks="false"}',
      richContent: {
        version: 1,
        blocks: [
          Block.Paragraph({
            children: [
              Inline.Text({ value: 'Listen to ' }),
              Inline.Link({
                href: 'https://example.com/story',
                title: null,
                children: [Inline.Text({ value: 'this story' })],
              }),
            ],
          }),
          Block.MusicEmbed({
            genres: [],
            blurb: null,
            showTracks: false,
            music: {
              entityType: 'album',
              entityId: 'album-1',
              title: 'Black Buildings',
              artists: ['The Detroit Escalator Co.'],
              description: null,
              imageUrl: null,
              canonicalUrl: 'https://example.com/album',
              links: [],
              tracks: [],
            },
          }),
          Block.MusicEmbed({
            genres: [],
            blurb: null,
            showTracks: false,
            music: {
              entityType: 'album',
              entityId: 'album-2',
              title: 'Colonial Patterns',
              artists: ['Huerco S.'],
              description: null,
              imageUrl: null,
              canonicalUrl: 'https://example.com/album-2',
              links: [],
              tracks: [],
            },
          }),
        ],
      },
    })

    const html = await render(post)
    const root = element(html)
    const links = findAll(root, 'a')
    expect(links.map((link) => link.attributes.href)).toEqual([
      '/profile/author',
      '/tweet/quoted%20note',
      'https://example.com/story',
      'https://example.com/album',
      'https://example.com/album-2',
    ])
    expect(links.every((link) => findAll(element(link.content), 'a').length === 0)).toBe(true)
    expect(html).toContain('Black Buildings')
    expect(html).toContain('Colonial Patterns')
    expect(html).not.toContain('::album')
    expect(hasClass(first(findAll(root, 'header')), 'tweet-byline')).toBe(true)
  })

  it('removes source directives before truncating fallback content', async () => {
    const post = {
      ...screen('quoted').post,
      content: `Hello\n::album{id="68c28b6e-5e5b-456e-9d3e-0dafdfdc78d3" tracks="false"}\n${'x'.repeat(200)}`,
      richContent: undefined,
    }

    const html = await render(post)
    expect(html).toContain('Hello')
    expect(html).not.toContain('::album')
    expect(html).not.toContain('68c28b6e')
    expect(html).toContain('/tweet/quoted')
  })
})
