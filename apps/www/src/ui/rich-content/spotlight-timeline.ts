import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import type { SpotlightStep } from '@gbfm/rich-content/spotlight'

import { artworkUrl } from '../artwork'
import { stepAllCovers } from './spotlight-pager'

const MIN_TILES = 24

/** Catalogue artwork is stored under a content hash, so the same image on different records shares it. */
export const coverKey = (src: string) => src.match(/\/([0-9a-f]{64})\/[^/?]+(?:\?|$)/)?.[1] ?? src

const uniqueCovers = (steps: ReadonlyArray<SpotlightStep>): ReadonlyArray<string> => [
  ...new Map(steps.flatMap(stepAllCovers).map((src) => [coverKey(src), src])).values(),
]

/** Where the strip centres: the middle of the current step's covers, or after the covers read so far. */
const focusOf = (
  covers: ReadonlyArray<string>,
  steps: ReadonlyArray<SpotlightStep>,
  current: number,
) => {
  const own = new Set(stepAllCovers(steps[current] ?? { kind: 'end' }).map(coverKey))
  const positions = covers.flatMap((src, index) => (own.has(coverKey(src)) ? [index] : []))

  if (positions.length > 0)
    return positions.reduce((sum, index) => sum + index, 0) / positions.length

  return uniqueCovers(steps.slice(0, current + 1)).length - 0.5
}

/**
 * Every record cover in the article, once each, in reading order, as one strip across the top
 * of the page. It glides to centre the current entry's records while always filling the width.
 * It is rendered from the intro onwards, hidden there, so every cover has loaded before the
 * reader moves.
 */
export const spotlightTimeline = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  current: number,
  label: (step: SpotlightStep) => string,
  onStep: (step: number) => Message,
): View.Content<Message> => {
  const covers = uniqueCovers(steps)

  if (covers.length === 0) return h.text('')

  const step = steps[current]
  const ending = step?.kind === 'end'
  const active = new Set(step ? stepAllCovers(step).map(coverKey) : [])
  const repeats = Math.ceil(MIN_TILES / covers.length)
  const tiles = Array.from({ length: repeats }, () => covers).flat()
  const firstStep = new Map<string, number>()

  steps.forEach((entry, index) =>
    stepAllCovers(entry).forEach((src) => {
      if (!firstStep.has(coverKey(src))) firstStep.set(coverKey(src), index)
    }),
  )

  return h.nav
    .class('spotlight-band')
    .attr('aria-label', 'Records in this article')
    .attr('data-state', step === undefined || step.kind === 'intro' ? 'idle' : 'active')
    .children([
      h.div
        .class('spotlight-band-track')
        .style({
          '--spotlight-focus': String(ending ? tiles.length : focusOf(covers, steps, current)),
          '--spotlight-count': String(tiles.length),
        })
        .children(
          tiles.map((src, index) => {
            const target = firstStep.get(coverKey(src)) ?? 0
            const entry = steps[target]
            const copy = index >= covers.length

            return h.button
              .key(`spotlight-tile-${index}`)
              .attr('type', 'button')
              .class('spotlight-band-tile')
              .attr('aria-label', entry ? `Go to ${label(entry)}` : 'Go to entry')
              .attr('title', entry ? label(entry) : undefined)
              .attr('aria-hidden', copy ? String(true) : undefined)
              .attr('tabindex', copy ? '-1' : undefined)
              .attr('data-active', ending || active.has(coverKey(src)) ? '' : undefined)
              .on('click', onStep(target))
              .children([
                h.img.attr('src', artworkUrl(src, 320)).attr('alt', '').attr('decoding', 'async'),
              ])
          }),
        ),
    ])
}
