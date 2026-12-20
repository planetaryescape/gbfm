import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import type { RichContentBlock, RichContentDocument } from '@gbfm/rich-content/schema'
import {
  headingText,
  spotlightSteps,
  spotlightStructure,
  stepAt,
  stepPosition,
  youtubeVideoId,
  type SpotlightChapter,
  type SpotlightStep,
} from '@gbfm/rich-content/spotlight'
import { Predicate } from 'effect'

import { spotlightPresentation } from '../../domain/editorial/spotlight-presentation'
import type { Video } from '../../video'
import { glyph } from '../icons'
import { blockView, inlineChildren, type BlockViewExtras } from './render'
import { spotlightContents } from './spotlight-contents'
import { spotlightEnding } from './spotlight-ending'
import { spotlightPager, stepCovers, upNextCard } from './spotlight-pager'
import { spotlightRecordWall } from './spotlight-record-wall'
import { spotlightRecords } from './spotlight-records'
import { spotlightReferences } from './spotlight-references'
import { spotlightTimeline } from './spotlight-timeline'

export interface SpotlightViewOptions<Message, R = never> {
  readonly at: string | null
  readonly seen: ReadonlyArray<string>
  readonly cover?: string | null
  readonly direction?: 'none' | 'forward' | 'backward'
  readonly onStep: (at: string | null) => Message
  readonly onVideo: (video: Video) => Message
  readonly musicActions?: BlockViewExtras<Message, R>['musicActions']
}

type MediaBlock = Extract<RichContentBlock, { readonly _tag: 'ExternalMediaEmbed' }>

const posterLayers = (id: string) =>
  `url(https://i.ytimg.com/vi/${id}/maxresdefault.jpg), url(https://i.ytimg.com/vi/${id}/hqdefault.jpg)`

const autoplay = (embedUrl: string) => {
  const url = new URL(embedUrl)

  url.searchParams.set('autoplay', '1')
  url.searchParams.set('rel', '0')

  return url.href
}

const videoPoster = <Message>(
  h: Html.H<Message>,
  block: MediaBlock,
  id: string,
  { onVideo }: Pick<SpotlightViewOptions<Message>, 'onVideo'>,
): View.Content<Message> =>
  h.figure.class('spotlight-video not-prose').children([
    h.button
      .attr('type', 'button')
      .class('spotlight-video-poster')
      .style({ backgroundImage: posterLayers(id) })
      .attr('aria-label', `Play video: ${block.title}`)
      .on(
        'click',
        onVideo({
          embedUrl: autoplay(block.embedUrl),
          canonicalUrl: block.canonicalUrl,
          title: block.title,
        }),
      )
      .children([
        h.span
          .class('spotlight-video-play')
          .attr('aria-hidden', String(true))
          .children([glyph(h, 'play', 'h-6 w-6')]),
        h.span
          .class('spotlight-video-meta')
          .children([
            h.span.class('spotlight-video-source').children(['YouTube']),
            h.span.class('spotlight-video-title').children([block.title]),
          ]),
      ]),
  ])

const spotlightBlock =
  <Message, R>(h: Html.H<Message>, options: SpotlightViewOptions<Message, R>) =>
  (block: RichContentBlock) => {
    if (!Predicate.isTagged(block, 'ExternalMediaEmbed') || block.provider !== 'youtube')
      return blockView(h, block, { musicActions: options.musicActions })

    const id = youtubeVideoId(block.canonicalUrl)

    return id === null
      ? blockView(h, block, { musicActions: options.musicActions })
      : videoPoster(h, block, id, options)
  }

const chapterName = (chapters: ReadonlyArray<SpotlightChapter>, index: number) => {
  const chapter = chapters[index]

  return chapter ? headingText(chapter.heading) : ''
}

const stepLabel = (step: SpotlightStep, chapters: ReadonlyArray<SpotlightChapter>): string => {
  if (step.kind === 'intro') return 'Intro'

  if (step.kind === 'end') return 'The end'

  return step.kind === 'chapter'
    ? chapterName(chapters, step.chapter)
    : headingText(step.value.heading)
}

const momentView = <Message, R>(
  h: Html.H<Message>,
  step: Extract<SpotlightStep, { readonly kind: 'moment' }>,
  chapters: ReadonlyArray<SpotlightChapter>,
  render: (block: RichContentBlock) => View.Content<Message, R>,
) => {
  const references = spotlightReferences(h, step.value.blocks, render)

  return h.article
    .class('spotlight-moment')
    .children([
      step.lead.length === 0
        ? h.text('')
        : h.div
            .class('spotlight-moment-lead')
            .children([
              h.p
                .class('spotlight-chapter-eyebrow not-prose')
                .children([chapterName(chapters, step.chapter)]),
              ...step.lead.map(render),
            ]),
      h.h3.children(inlineChildren(h, step.value.heading.children)),
      ...spotlightRecords(h, step.value.blocks, references.render),
      references.styles,
    ])
}

const stepView = <Message, R>(
  h: Html.H<Message>,
  step: SpotlightStep,
  chapters: ReadonlyArray<SpotlightChapter>,
  render: (block: RichContentBlock) => View.Content<Message, R>,
  ending: {
    readonly closing: ReadonlyArray<View.Content<Message, R>>
    readonly records: View.Content<Message, R>
    readonly again: View.Content<Message, R>
  },
) => {
  if (step.kind === 'intro')
    return h.div
      .class('spotlight-intro')
      .children([h.div.class('spotlight-intro-prose').children(step.blocks.map(render))])

  if (step.kind === 'end') return spotlightEnding(h, ending)

  if (step.kind === 'chapter')
    return h.div
      .class('spotlight-chapter')
      .children([
        h.header
          .class('spotlight-chapter-head not-prose')
          .children([h.h2.children(inlineChildren(h, step.value.heading.children))]),
        ...step.value.lead.map(render),
      ])

  return momentView(h, step, chapters, render)
}

const againCard = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  label: (step: SpotlightStep) => string,
  go: (index: number) => Message,
): View.Content<Message> => {
  const first = steps[1]

  return first && first.kind !== 'end'
    ? upNextCard(h, {
        eyebrow: 'From the top',
        title: label(first),
        covers: stepCovers(first),
        label: 'Back to the beginning',
        className: 'spotlight-again',
        onClick: go(1),
      })
    : h.text('')
}

/** Editorial reading layout that walks readers through one moment at a time. */
export const spotlightView = <Message, R = never>(
  h: Html.H<Message>,
  document: RichContentDocument,
  options: SpotlightViewOptions<Message, R>,
) => {
  const presentation = spotlightPresentation(document.blocks)
  const structure = spotlightStructure(presentation.blocks)
  const steps = spotlightSteps(structure)
  const current = stepAt(steps, options.at)

  const go = (index: number) => {
    const target = steps[index]

    return options.onStep(target ? stepPosition(target) : null)
  }

  const step = steps[current]
  const render = spotlightBlock(h, options)
  const label = (target: SpotlightStep) => stepLabel(target, structure.chapters)
  const reading = step?.kind === 'moment' || step?.kind === 'chapter'

  return h.div
    .class('rich-content spotlight')
    .id('spotlight')
    .children([
      spotlightTimeline(h, steps, current, label, go),
      step
        ? h.div
            .class('spotlight-stage')
            .attr('data-direction', options.direction ?? 'none')
            .attr('role', 'region')
            .attr('aria-label', 'Current editorial entry')
            .attr('aria-live', 'polite')
            .attr('tabindex', String(0))
            .children([
              h.div
                .key(`spotlight-step-${current}`)
                .class('spotlight-step')
                .children([
                  stepView(h, step, structure.chapters, render, {
                    closing: presentation.closing.map(render),
                    records: spotlightRecordWall(h, steps, label, go),
                    again: againCard(h, steps, label, go),
                  }),
                ]),
            ])
        : h.text(''),
      reading
        ? h.aside
            .class('spotlight-rail not-prose')
            .attr('aria-label', 'Reading controls')
            .children([
              spotlightContents(h, {
                steps,
                current,
                chapters: structure.chapters,
                seen: options.seen,
                cover: options.cover,
                label,
                onStep: go,
              }),
              spotlightPager(h, { steps, current, label, onStep: go }),
            ])
        : h.text(''),
    ])
}

export interface SpotlightStartOptions<Message, R> {
  readonly onStep: (at: string | null) => Message
  readonly onboarding?: View.Content<Message, R>
}

/** The intro's way in: the first entry as an up-next card, with any listening setup beneath it. */
export const spotlightStart = <Message, R = never>(
  h: Html.H<Message>,
  document: RichContentDocument,
  { onStep, onboarding }: SpotlightStartOptions<Message, R>,
) => {
  const structure = spotlightStructure(spotlightPresentation(document.blocks).blocks)
  const first = spotlightSteps(structure)[1]

  return h.div.class('spotlight-intro-actions not-prose').children([
    first && first.kind !== 'end'
      ? upNextCard(h, {
          eyebrow: 'Start',
          title: stepLabel(first, structure.chapters),
          covers: stepCovers(first),
          label: 'Start',
          className: 'spotlight-begin',
          onClick: onStep(stepPosition(first)),
        })
      : h.text(''),
    onboarding ?? h.text(''),
  ])
}
