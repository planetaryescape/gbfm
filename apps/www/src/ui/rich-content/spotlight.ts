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
import { artworkUrl } from '../artwork'
import { pixelIcon, pixelPlayPath } from '../icons'
import { blockView, inlineChildren, type BlockViewExtras } from './render'
import { spotlightContents } from './spotlight-contents'
import { spotlightEnding } from './spotlight-ending'
import { spotlightPager, stepCovers, upNextCard } from './spotlight-pager'
import { spotlightRecords } from './spotlight-records'
import { spotlightReferences } from './spotlight-references'

export interface SpotlightViewOptions<Message, R = never> {
  readonly at: string | null
  readonly seen: ReadonlyArray<string>
  readonly direction?: 'none' | 'forward' | 'backward'
  readonly onStep: (at: string | null) => Message
  readonly onVideo: (video: Video) => Message
  readonly musicActions?: BlockViewExtras<Message, R>['musicActions']
  readonly endArtwork?: View.Content<Message, R>
  readonly identity?: {
    readonly title: string
    readonly banner: { readonly src: string; readonly alt: string } | null
  }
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
  ending: {
    readonly artwork?: View.Content<Message, R>
    readonly closing: ReadonlyArray<View.Content<Message, R>>
  },
) => {
  if (step.kind === 'intro')
    return h.div
      .class('spotlight-intro')
      .children([h.div.class('spotlight-intro-prose').children(step.blocks.map(render))])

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

const backdropSource = (step: SpotlightStep | undefined, banner: string | null) => {
  if (step === undefined || step.kind === 'intro' || step.kind === 'end') return banner

  return stepCovers(step)[0] ?? banner
}

const backdropView = <Message>(
  h: Html.H<Message>,
  step: SpotlightStep | undefined,
  banner: string | null,
): View.Content<Message> => {
  const source = backdropSource(step, banner)

  return h.div
    .class('spotlight-backdrop')
    .attr('aria-hidden', String(true))
    .attr('data-mode', step?.kind === 'intro' || step?.kind === 'end' ? 'mosaic' : 'record')
    .children([
      source
        ? h.img
            .key(`spotlight-backdrop-${source}`)
            .class('spotlight-backdrop-image')
            .attr('src', artworkUrl(source, 640))
            .attr('alt', '')
            .attr('decoding', 'async')
        : h.text(''),
      h.span.class('spotlight-backdrop-scrim').children([]),
    ])
}

const railHeader = <Message>(
  h: Html.H<Message>,
  identity: NonNullable<SpotlightViewOptions<Message>['identity']>,
  onClick: Message,
): View.Content<Message> =>
  h.button
    .attr('type', 'button')
    .class('spotlight-rail-header')
    .attr('aria-label', `Back to the start of ${identity.title}`)
    .on('click', onClick)
    .children([h.span.class('spotlight-rail-title').children([identity.title])])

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
      backdropView(h, step, options.identity?.banner?.src ?? null),
      reading && options.identity?.banner
        ? h.div
            .class('spotlight-band')
            .attr('aria-hidden', String(true))
            .children([
              h.div.class('spotlight-band-image').style({
                backgroundImage: `url("${artworkUrl(options.identity.banner.src, 1280)}")`,
              }),
            ])
        : step?.kind === 'intro' && options.identity?.banner
          ? h
              .el('link')
              .attr('rel', 'preload')
              .attr('as', 'image')
              .attr('href', artworkUrl(options.identity.banner.src, 1280))
          : h.text(''),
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
                    {
                      artwork: options.endArtwork,
                      closing: presentation.closing.map(render),
                    },
                  ),
                ]),
            ])
        : h.text(''),
      reading
        ? h.aside
            .class('spotlight-rail not-prose')
            .attr('aria-label', 'Reading controls')
            .children([
              options.identity ? railHeader(h, options.identity, go(0)) : h.text(''),
              spotlightContents(h, {
                steps,
                current,
                chapters: structure.chapters,
                seen: options.seen,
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
