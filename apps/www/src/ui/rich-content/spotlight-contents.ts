import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import {
  headingText,
  stepPosition,
  type SpotlightChapter,
  type SpotlightStep,
} from '@gbfm/rich-content/spotlight'

import { artworkUrl, imageSource } from '../artwork'
import { glyph } from '../icons'
import { stepCovers } from './spotlight-pager'

export interface SpotlightContentsOptions<Message> {
  readonly steps: ReadonlyArray<SpotlightStep>
  readonly current: number
  readonly chapters: ReadonlyArray<SpotlightChapter>
  readonly seen: ReadonlyArray<string>
  readonly cover?: string | null
  readonly label: (step: SpotlightStep) => string
  readonly onStep: (step: number) => Message
}

const pad = (value: number) => String(value).padStart(2, '0')

const isSeen = (step: SpotlightStep, seen: ReadonlyArray<string>) =>
  seen.includes(stepPosition(step) ?? 'intro')

const entryMarker = <Message>(h: Html.H<Message>, active: boolean, number: string) =>
  h.span
    .class('spotlight-contents-marker')
    .children([active ? glyph(h, 'arrowRight', 'h-3.5 w-3.5') : number])

const THUMBNAIL_WIDTH = 96

export const entryCoverSource = (step: SpotlightStep, articleCover?: string | null) =>
  step.kind === 'intro' ? articleCover || undefined : stepCovers(step)[0]

const entryCover = <Message>(
  h: Html.H<Message>,
  step: SpotlightStep,
  articleCover: string | null | undefined,
) => {
  const cover = entryCoverSource(step, articleCover)

  return cover
    ? imageSource(h, step.kind === 'intro' ? artworkUrl(cover, THUMBNAIL_WIDTH) : cover)
        .class('spotlight-contents-cover')
        .attr('alt', '')
        .attr('loading', 'lazy')
        .attr('decoding', 'async')
    : h.span.class('spotlight-contents-cover spotlight-contents-cover-empty').children([])
}

const entry = <Message>(
  h: Html.H<Message>,
  options: SpotlightContentsOptions<Message>,
  step: SpotlightStep,
  index: number,
  number: string,
): View.Content<Message> => {
  const active = index === options.current
  const seen = !active && isSeen(step, options.seen)

  return h.li.children([
    h.button
      .attr('type', 'button')
      .class('spotlight-contents-link')
      .attr('aria-label', seen ? `${options.label(step)} (read)` : options.label(step))
      .attr('aria-current', active ? 'step' : undefined)
      .attr('data-seen', seen ? '' : undefined)
      .on('click', options.onStep(index))
      .children([
        entryMarker(h, active, number),
        entryCover(h, step, options.cover),
        h.span.class('spotlight-contents-title').children([options.label(step)]),
        seen
          ? h.span.class('spotlight-contents-seen').attr('aria-label', 'Read').children(['✓'])
          : h.text(''),
      ]),
  ])
}

const locationParts = (
  step: SpotlightStep | undefined,
  chapters: ReadonlyArray<SpotlightChapter>,
) => {
  if (step === undefined || step.kind === 'intro' || step.kind === 'end') return null

  const chapter = chapters[step.chapter]
  const name = chapter ? headingText(chapter.heading) : ''

  return step.kind === 'moment'
    ? { name, count: `${step.position + 1} / ${chapter?.moments.length ?? 0}` }
    : { name, count: '' }
}

const progressTrack = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  current: number,
) =>
  h.span
    .class('spotlight-contents-track')
    .attr('role', 'progressbar')
    .attr('aria-label', 'Reading progress')
    .attr('aria-valuemin', String(1))
    .attr('aria-valuemax', String(steps.length))
    .attr('aria-valuenow', String(current + 1))
    .children(
      steps.map((_, index) =>
        h.span
          .class('spotlight-contents-tick')
          .attr('data-state', index < current ? 'done' : index === current ? 'now' : 'todo')
          .children([]),
      ),
    )

/** The reader's tracklist: where you are, what you've read, and a jump to any entry. */
export const spotlightContents = <Message>(
  h: Html.H<Message>,
  options: SpotlightContentsOptions<Message>,
): View.Content<Message> => {
  const { steps, current, chapters } = options
  const location = locationParts(steps[current], chapters)

  const chapterEntries = (chapter: number) =>
    steps.flatMap((step, index) =>
      'chapter' in step && step.chapter === chapter
        ? [entry(h, options, step, index, pad(step.kind === 'moment' ? step.position + 1 : 1))]
        : [],
    )

  return h.div.class('spotlight-contents not-prose').children([
    h.details
      .key(`spotlight-contents-${current}`)
      .class('spotlight-contents-disclosure')
      .children([
        h.summary
          .class('spotlight-contents-toggle')
          .attr(
            'aria-label',
            `Contents. You are at ${location ? `${location.name} ${location.count}` : 'the intro'}`,
          )
          .children([
            h.span
              .class('spotlight-contents-toggle-label')
              .children([
                h.span
                  .class('spotlight-contents-now')
                  .children([glyph(h, 'arrowRight', 'h-3 w-3')]),
                h.span.class('spotlight-progress-label').children([location?.name ?? '']),
              ]),
            h.span
              .class('spotlight-contents-toggle-meta')
              .children([
                location?.count
                  ? h.span.class('spotlight-contents-count').children([location.count])
                  : h.text(''),
                h.span
                  .class('spotlight-contents-chevron')
                  .children([glyph(h, 'chevronDown', 'h-4 w-4')]),
              ]),
          ]),
        h.nav
          .class('spotlight-contents-panel')
          .attr('aria-label', 'Contents')
          .children([
            h.ol
              .class('spotlight-contents-list')
              .children([entry(h, options, steps[0] ?? { kind: 'intro', blocks: [] }, 0, '00')]),
            ...chapters.map((chapter, index) =>
              h.section
                .class('spotlight-contents-chapter')
                .children([
                  h.p
                    .class('spotlight-contents-chapter-name')
                    .children([
                      h.span
                        .class('spotlight-contents-side')
                        .children([`Side ${String.fromCharCode(65 + (index % 26))}`]),
                      headingText(chapter.heading),
                    ]),
                  h.ol.class('spotlight-contents-list').children(chapterEntries(index)),
                ]),
            ),
          ]),
      ]),
    progressTrack(h, steps, current),
  ])
}
