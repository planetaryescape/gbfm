import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import type { SpotlightStep } from '@gbfm/rich-content/spotlight'

import { artworkUrl } from '../artwork'
import { stepAllCovers } from './spotlight-pager'

interface Tile {
  readonly src: string
  readonly step: number
}

const tilesOf = (steps: ReadonlyArray<SpotlightStep>): ReadonlyArray<Tile> =>
  steps.flatMap((step, index) =>
    [...new Set(stepAllCovers(step))].map((src) => ({ src, step: index })),
  )

/** The tile position the strip centres on: the middle of the current step's covers, or the gap where they would be. */
const focusOf = (tiles: ReadonlyArray<Tile>, current: number, last: number) => {
  if (current >= last) return (tiles.length - 1) / 2

  const first = tiles.findIndex((tile) => tile.step >= current)

  if (first === -1) return tiles.length - 0.5

  const count = tiles.filter((tile) => tile.step === current).length

  return first + Math.max(count, 1) / 2 - 0.5
}

/**
 * Every record cover in the article, in reading order, as one strip across the top of the
 * page. It glides to centre the current entry's records. It is rendered from the intro
 * onwards, hidden there, so every cover is already loaded by the time the reader moves.
 */
export const spotlightTimeline = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  current: number,
): View.Content<Message> => {
  const tiles = tilesOf(steps)

  if (tiles.length === 0) return h.text('')

  const step = steps[current]
  const state = step === undefined || step.kind === 'intro' ? 'idle' : 'active'
  const ending = step?.kind === 'end'

  return h.div
    .class('spotlight-band')
    .attr('aria-hidden', String(true))
    .attr('data-state', state)
    .children([
      h.div
        .class('spotlight-band-track')
        .style({ '--spotlight-focus': String(focusOf(tiles, current, steps.length - 1)) })
        .children(
          tiles.map((tile, index) =>
            h.img
              .key(`spotlight-tile-${index}`)
              .class('spotlight-band-tile')
              .attr('src', artworkUrl(tile.src, 320))
              .attr('alt', '')
              .attr('decoding', 'async')
              .attr('data-active', ending || tile.step === current ? '' : undefined),
          ),
        ),
    ])
}
