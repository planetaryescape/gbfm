import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import type { RichContentBlock } from '@gbfm/rich-content/schema'
import type { SpotlightStep } from '@gbfm/rich-content/spotlight'
import { Predicate } from 'effect'

import { iconPaths, pixelArrowRightPath, pixelIcon } from '../icons'

const COVER_LIMIT = 3

const blockCovers = (block: RichContentBlock): ReadonlyArray<string> => {
  if (Predicate.isTagged(block, 'MusicEmbed'))
    return block.music.imageUrl ? [block.music.imageUrl] : []

  if (Predicate.isTagged(block, 'CardGroup')) return block.children.flatMap(blockCovers)

  return []
}

export const stepAllCovers = (step: SpotlightStep): ReadonlyArray<string> => {
  if (step.kind === 'moment') return [...step.lead, ...step.value.blocks].flatMap(blockCovers)

  if (step.kind === 'chapter') return step.value.lead.flatMap(blockCovers)

  return []
}

export const stepCovers = (step: SpotlightStep): ReadonlyArray<string> =>
  stepAllCovers(step).slice(0, COVER_LIMIT)

const coverStack = <Message>(h: Html.H<Message>, covers: ReadonlyArray<string>) =>
  covers.length === 0
    ? h.span
        .class('spotlight-up-next-covers spotlight-up-next-covers-empty')
        .attr('aria-hidden', String(true))
        .children([])
    : h.span
        .class('spotlight-up-next-covers')
        .attr('data-count', String(covers.length))
        .attr('aria-hidden', String(true))
        .children(
          covers.map((src) =>
            h.img
              .attr('src', src)
              .attr('alt', '')
              .attr('loading', 'lazy')
              .attr('decoding', 'async'),
          ),
        )

export interface UpNextCardOptions<Message> {
  readonly eyebrow: string
  readonly title: string
  readonly covers: ReadonlyArray<string>
  readonly label: string
  readonly hint?: string
  readonly className?: string
  readonly onClick: Message
}

/** The queue-style card that moves a reader on, shared by the intro's start and each entry's next step. */
export const upNextCard = <Message>(
  h: Html.H<Message>,
  { eyebrow, title, covers, label, hint, className, onClick }: UpNextCardOptions<Message>,
): View.Content<Message> =>
  h.button
    .attr('type', 'button')
    .class(['spotlight-up-next', className].filter(Boolean).join(' '))
    .attr('aria-label', label)
    .attr('title', hint)
    .on('click', onClick)
    .children([
      coverStack(h, covers),
      h.span
        .class('spotlight-up-next-copy')
        .children([
          h.span.class('spotlight-up-next-eyebrow').children([eyebrow]),
          h.span.class('spotlight-up-next-title').children([title]),
        ]),
      h.span
        .class('spotlight-up-next-go')
        .children([pixelIcon(h, pixelArrowRightPath, 'h-5 w-5', true)]),
    ])

export interface SpotlightPagerOptions<Message> {
  readonly steps: ReadonlyArray<SpotlightStep>
  readonly current: number
  readonly label: (step: SpotlightStep) => string
  readonly onStep: (step: number) => Message
}

/** Moves through a spotlight like a queue: the next entry presented as up next, and a quiet way back. */
export const spotlightPager = <Message>(
  h: Html.H<Message>,
  { steps, current, label, onStep }: SpotlightPagerOptions<Message>,
): View.Content<Message> => {
  const previous = steps[current - 1]
  const next = steps[current + 1]

  return h.nav
    .class('spotlight-controls not-prose')
    .attr('aria-label', 'Move through the article')
    .children([
      next
        ? upNextCard(h, {
            eyebrow: next.kind === 'end' ? 'Last stop' : 'Up next',
            title: label(next),
            covers: stepCovers(next),
            label: 'Next entry',
            hint: 'Next (→ / l)',
            className: 'spotlight-next',
            onClick: onStep(current + 1),
          })
        : h.text(''),
      previous
        ? h.button
            .attr('type', 'button')
            .class('spotlight-back')
            .attr('aria-label', 'Previous entry')
            .attr('title', 'Previous (← / h)')
            .on('click', onStep(current - 1))
            .children([
              pixelIcon(h, iconPaths.chevronLeft, 'h-4 w-4'),
              h.span.class('spotlight-back-prefix').children(['Back to']),
              h.span.class('spotlight-back-title').children([label(previous)]),
            ])
        : h.text(''),
    ])
}
