import { UiSchema } from '@effect/ui'
import { Html, HtmlServer } from '@effect/ui/html'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { spotlightStructure, spotlightSteps, stepTitle } from '@gbfm/rich-content/spotlight'
import { Effect, Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { attribute, element, findAll, first } from '../ssr-html.test-support'
import { spotlightContents } from './spotlight-contents'

const { document } = parseRichContent(
  ['Intro paragraph.', '## Zimbabwe', '### Tuku', 'Matope has such a nice tempo.'].join('\n\n'),
)

const structure = spotlightStructure(Schema.decodeUnknownSync(RichContentDocument)(document).blocks)

const steps = spotlightSteps(structure)

const FixtureMessage = UiSchema.TaggedEnum({ Stepped: { step: Schema.Number } })

const Fixture = Html.component({
  name: 'SpotlightContentsCoverFixture',
  props: Schema.Struct({ cover: Schema.NullOr(Schema.String) }),
  model: Schema.Null,
  message: FixtureMessage,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    spotlightContents(h, {
      steps,
      current: 0,
      chapters: structure.chapters,
      seen: [],
      cover: h.props.cover,
      label: (step) => (step.kind === 'intro' ? 'Intro' : stepTitle(step, structure.chapters)),
      onStep: (step) => FixtureMessage.Stepped({ step }),
    }),
})

const render = (cover: string | null) =>
  Effect.runPromise(
    HtmlServer.renderToHtml(Fixture, { cover }).pipe(Effect.map(({ html }) => html)),
  )

const introCover = (html: string) => {
  const link = first(findAll(element(html), '.spotlight-contents-link'))

  return first(findAll(link, '.spotlight-contents-cover'))
}

describe('spotlight contents intro thumbnail', () => {
  it('shows the article cover as a bounded CDN thumbnail beside Intro', async () => {
    const cover = introCover(await render('https://cdn.goosebumps.fm/user-content/a/cover.webp'))
    expect(cover.tag).toBe('img')
    expect(attribute(cover, 'src')).toBe(
      'https://cdn.goosebumps.fm/user-content/a/cover.webp?w=96&q=80&f=webp',
    )
    expect(attribute(cover, 'alt')).toBe('')
  })

  it('leaves non-CDN article covers untouched', async () => {
    const cover = introCover(await render('https://i.scdn.co/image/ab67616d0000b273'))
    expect(attribute(cover, 'src')).toBe('https://i.scdn.co/image/ab67616d0000b273')
  })

  it('holds a private cover inert until the preview session is installed', async () => {
    const privateCover = 'https://cdn.goosebumps.fm/user-content/private/draft/cover.webp'
    const cover = introCover(await render(privateCover))
    expect(attribute(cover, 'src')).toBeUndefined()
    expect(attribute(cover, 'data-private-media-src')).toBe(privateCover)
  })

  it('keeps the placeholder only when the article has no cover', async () => {
    const cover = introCover(await render(null))
    expect(cover.tag).toBe('span')
    expect(cover.attributes.class).toContain('spotlight-contents-cover-empty')
  })
})
