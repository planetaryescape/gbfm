import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import type { SpotlightStep } from '@gbfm/rich-content/spotlight'

import { artworkUrl } from '../artwork'
import { stepAllCovers } from './spotlight-pager'
import { coverKey } from './spotlight-timeline'

interface WallRecord {
  readonly src: string
  readonly step: number
}

const recordsOf = (steps: ReadonlyArray<SpotlightStep>): ReadonlyArray<WallRecord> => {
  const seen = new Set<string>()

  return steps.flatMap((step, index) =>
    stepAllCovers(step).flatMap((src) => {
      const key = coverKey(src)

      if (seen.has(key)) return []
      seen.add(key)

      return [{ src, step: index }]
    }),
  )
}

/** Every record in the article as one wall of covers; each cover returns to the entry it came from. */
export const spotlightRecordWall = <Message>(
  h: Html.H<Message>,
  steps: ReadonlyArray<SpotlightStep>,
  label: (step: SpotlightStep) => string,
  onStep: (step: number) => Message,
): View.Content<Message> => {
  const records = recordsOf(steps)

  if (records.length === 0) return h.text('')

  return h.section
    .class('spotlight-wall not-prose')
    .attr('aria-label', 'Every record in this article')
    .children([
      h.p.class('spotlight-wall-title').children([`The records · ${records.length}`]),
      h.ul.class('spotlight-wall-grid').children(
        records.map((record) => {
          const target = steps[record.step]
          const name = target ? label(target) : ''

          return h.li.key(`spotlight-wall-${record.step}-${coverKey(record.src)}`).children([
            h.button
              .attr('type', 'button')
              .class('spotlight-wall-record')
              .attr('aria-label', `Go to ${name}`)
              .attr('title', name)
              .on('click', onStep(record.step))
              .children([
                h.img
                  .attr('src', artworkUrl(record.src, 320))
                  .attr('alt', '')
                  .attr('loading', 'lazy')
                  .attr('decoding', 'async'),
              ]),
          ])
        }),
      ),
    ])
}
