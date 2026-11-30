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
import { iconPaths, pixelIcon, pixelPlayPath } from '../icons'
import { blockView, inlineChildren, type BlockViewExtras } from './render'
import { spotlightEnding } from './spotlight-ending'
import { spotlightRecords } from './spotlight-records'
import { spotlightReferences } from './spotlight-references'

export interface SpotlightViewOptions<Message, R = never> {
  readonly at: string | null
  readonly seen: ReadonlyArray<string>
  readonly direction?: 'none' | 'forward' | 'backward'
  readonly onStep: (at: string | null) => Message
  readonly onVideo: (video: Video) => Message
  readonly musicActions?: BlockViewExtras<Message, R>['musicActions']
  readonly onboarding?: View.Content<Message, R>
  readonly endArtwork?: View.Content<Message, R>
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
          .children([pixelIcon(h, pixelPlayPath, 'h-6 w-6', true)]),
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

const locationLabel = (
  step: SpotlightStep | undefined,
  chapters: ReadonlyArray<SpotlightChapter>,
) => {
  if (step?.kind === 'moment')
    return `${chapterName(chapters, step.chapter)} · ${step.position + 1} / ${chapters[step.chapter]?.moments.length ?? 0}`

  if (step?.kind === 'chapter') return chapterName(chapters, step.chapter)

  return ''
}

const contentsEntry = <Message>(
  h: Html.H<Message>,
  label: string,
  active: boolean,
  onClick: Message,
): View.Content<Message> =>
  h.li.children([
    h.button
      .attr('type', 'button')
      .class('spotlight-contents-link')
      .attr('aria-current', active ? 'step' : undefined)
      .on('click', onClick)
      .children([label]),
  ])

const contentsView = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  current: number,
  chapters: ReadonlyArray<SpotlightChapter>,
  onStep: (step: number) => Message,
): View.Content<Message> => {
  const step = steps[current]

  const chapterEntries = (chapter: number) =>
    steps.flatMap((entry, index) =>
      'chapter' in entry && entry.chapter === chapter
        ? [contentsEntry(h, stepLabel(entry, chapters), index === current, onStep(index))]
        : [],
    )

  return h.details
    .key(`spotlight-contents-${current}`)
    .class('spotlight-contents not-prose')
    .children([
      h.summary
        .class('spotlight-contents-toggle')
        .attr('aria-label', `Contents. You are at ${locationLabel(step, chapters)}`)
        .children([
          h.span.class('spotlight-progress-label').children([locationLabel(step, chapters)]),
          pixelIcon(h, iconPaths.chevronDown, 'h-4 w-4'),
        ]),
      h.nav
        .class('spotlight-contents-panel')
        .attr('aria-label', 'Contents')
        .children([
          h.ol
            .class('spotlight-contents-list')
            .children([contentsEntry(h, 'Intro', current === 0, onStep(0))]),
          ...chapters.map((chapter, index) =>
            h.section
              .class('spotlight-contents-chapter')
              .children([
                h.p
                  .class('spotlight-contents-chapter-name')
                  .children([headingText(chapter.heading)]),
                h.ol.class('spotlight-contents-list').children(chapterEntries(index)),
              ]),
          ),
        ]),
      h.div
        .class('sr-only')
        .attr('role', 'progressbar')
        .attr('aria-label', 'Reading progress')
        .attr('aria-valuemin', String(1))
        .attr('aria-valuemax', String(steps.length))
        .attr('aria-valuenow', String(current + 1))
        .children([]),
    ])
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
  start: Message,
  onboarding: View.Content<Message, R>,
  ending: {
    readonly artwork?: View.Content<Message, R>
    readonly closing: ReadonlyArray<View.Content<Message, R>>
  },
) => {
  if (step.kind === 'intro')
    return h.div.class('spotlight-intro').children([
      h.div.class('spotlight-intro-prose').children(step.blocks.map(render)),
      h.div.class('spotlight-intro-actions not-prose').children([
        h.button
          .attr('type', 'button')
          .class('btn btn-primary spotlight-begin')
          .on('click', start)
          .children(['Start', pixelIcon(h, iconPaths.chevronRight, 'h-5 w-5')]),
        onboarding,
      ]),
    ])

  if (step.kind === 'end') return spotlightEnding(h, { ...ending, restart: start })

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

const controlsView = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  current: number,
  chapters: ReadonlyArray<SpotlightChapter>,
  onStep: (step: number) => Message,
): View.Content<Message> => {
  const previous = steps[current - 1]
  const next = steps[current + 1]

  return h.nav
    .class('spotlight-controls not-prose')
    .attr('aria-label', 'Move through the article')
    .children([
      previous
        ? h.button
            .attr('type', 'button')
            .class('spotlight-pager spotlight-back')
            .attr('aria-label', 'Previous entry')
            .attr('title', 'Previous (← / h)')
            .on('click', onStep(current - 1))
            .children([
              h.span
                .class('spotlight-pager-direction')
                .children([pixelIcon(h, iconPaths.chevronLeft, 'h-4 w-4'), 'Previous']),
              h.span.class('spotlight-pager-title').children([stepLabel(previous, chapters)]),
            ])
        : h.span.children([]),
      next
        ? h.button
            .attr('type', 'button')
            .class('spotlight-pager spotlight-next')
            .attr('aria-label', 'Next entry')
            .attr('title', 'Next (→ / l)')
            .on('click', onStep(current + 1))
            .children([
              h.span
                .class('spotlight-pager-direction')
                .children(['Next', pixelIcon(h, iconPaths.chevronRight, 'h-4 w-4')]),
              h.span.class('spotlight-pager-title').children([stepLabel(next, chapters)]),
            ])
        : h.span.children([]),
    ])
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

  return h.div
    .class('rich-content spotlight')
    .id('spotlight')
    .children([
      step?.kind === 'intro'
        ? h.text('')
        : h.header
            .class('spotlight-header')
            .children([contentsView(h, steps, current, structure.chapters, go)]),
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
                  stepView(
                    h,
                    step,
                    structure.chapters,
                    render,
                    go(current === steps.length - 1 ? 0 : 1),
                    options.onboarding ?? h.text(''),
                    {
                      artwork: options.endArtwork,
                      closing: presentation.closing.map(render),
                    },
                  ),
                ]),
              step.kind === 'moment' || step.kind === 'chapter'
                ? controlsView(h, steps, current, structure.chapters, go)
                : h.text(''),
            ])
        : h.text(''),
    ])
}
