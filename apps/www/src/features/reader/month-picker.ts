import type { Html } from '@effect/ui/html'
import type { MicroPostTimelineMonth } from '@gbfm/api/navigation'

import { glyph } from '../../ui/icons'
import type { ReaderPageMessage } from './contracts'
import { monthLabel, timelineMonths } from './timeline'

export const ReaderMonthPicker = (
  h: Html.H<ReaderPageMessage>,
  timeline: ReadonlyArray<MicroPostTimelineMonth>,
  current: string,
) => {
  if (timeline.length === 0)
    return h.span
      .class('reader-tool')
      .attr('aria-disabled', 'true')
      .attr('aria-description', 'Month archive unavailable')
      .children(glyph(h, 'calendar', 'size-5'))
  const months = timelineMonths(timeline)
  const years = [...new Set(months.map((month) => month.month.slice(0, 4)))]

  return h.details.attrs({ 'data-tweet-dock': '', name: 'reader-tools' }).children(
    h.summary
      .attrs({
        'aria-label': 'Visit a month',
        'aria-description': 'Browse tweets by month',
      })
      .class('reader-tool')
      .children(glyph(h, 'calendar', 'size-5'), h.span.class('sr-only').children('Visit a month')),
    h.form
      .attrs({ method: 'get', action: '/tweet' })
      .class('reader-panel flex items-center gap-2')
      .children(
        h.label
          .attr('for', 'reader-month')
          .class('sr-only')
          .children('Open a post from another time.'),
        h.select
          .attrs({ id: 'reader-month', name: 'visit', 'aria-label': 'Choose a month' })
          .class('h-11 w-full min-w-0 rounded-sm border border-border bg-background px-3 text-sm')
          .children(
            years.map((year) =>
              h.optgroup.attr('label', year).children(
                months
                  .filter((month) => month.month.startsWith(year))
                  .map((month) =>
                    h.option
                      .attrs({
                        value: month.newestSlug ?? '',
                        disabled: month.newestSlug === null ? '' : undefined,
                        selected: month.month === current ? '' : undefined,
                      })
                      .children(monthLabel(month.month)),
                  ),
              ),
            ),
          ),
        h.button.attr('type', 'submit').class('btn').children('Visit'),
      ),
  )
}
