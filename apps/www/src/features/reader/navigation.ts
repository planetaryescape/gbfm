import type { Html } from '@effect/ui/html'
import type { MicroPostNeighboursResponse, MicroPostTimelineMonth } from '@gbfm/api/navigation'

import { glyph } from '../../ui/icons'
import { tweetHref } from './cards'
import { ReaderPageMessage, type ReaderPageModel } from './contracts'
import { nextUnread, UnreadTarget } from './decisions'
import { ReaderMonthPicker } from './month-picker'
import { ReaderNewer, ReaderOlder } from './mounts'
import { calendarDate, relativeAge } from './timeline'

export const ReaderDate = <Message>(h: Html.H<Message>, at: string, renderedAt: number) => {
  const date = calendarDate(at)
  const stamp = new Date(at)
  const day = String(stamp.getUTCDate()).padStart(2, '0')

  const month = stamp.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })

  return h.div
    .class('tweet-reader-date')
    .children(
      h
        .el('time')
        .attr('datetime', at)
        .children(
          h.span.class('sr-only').children(date),
          h.span.attr('aria-hidden', 'true').class('tweet-reader-day').children(day),
          h.span.attr('aria-hidden', 'true').class('tweet-reader-month').children(month),
        ),
      h.span.class('text-sm text-muted-foreground').children(relativeAge(at, renderedAt)),
    )
}

const arrowClass =
  'btn inline-flex min-h-11 min-w-20 items-center justify-center gap-1 min-[375px]:min-w-24'

const optionsClass = 'btn btn-quiet inline-flex min-h-11 cursor-pointer items-center gap-1 text-sm'

const navigationClass = 'tweet-reader-navigation relative flex shrink-0 items-center gap-x-1'

export const readerHintClass =
  'tweet-reader-hint flex h-11 items-center justify-end text-xs text-muted-foreground'

const progressClass =
  'tweet-reader-progress flex h-11 items-center gap-3 text-xs text-muted-foreground'

const arrowLabel = { newer: 'Previous', older: 'Next' }

const arrowContent = <Message>(h: Html.H<Message>, direction: 'newer' | 'older') => [
  direction === 'newer' && glyph(h, 'chevronLeft', 'size-4 shrink-0'),
  arrowLabel[direction],
  direction === 'older' && glyph(h, 'chevronRight', 'size-4 shrink-0'),
]

export const ReaderPreviewHeader = <Message>(
  h: Html.H<Message>,
  date: { readonly at: string; readonly renderedAt: number } | null,
  neighbours: { readonly older: string | null; readonly newer: string | null } | null = null,
  retry?: Message,
) =>
  h.header.class('tweet-reader-rail space-y-4').children(
    date
      ? ReaderDate(h, date.at, date.renderedAt)
      : h.div
          .attr('aria-hidden', 'true')
          .class('tweet-reader-date')
          .children(h.div.class('h-6 w-48 rounded bg-muted')),
    h.nav
      .attr('aria-label', 'Tweet reader')
      .class(navigationClass)
      .children(
        h.div
          .class('flex items-center gap-2')
          .children(
            previewArrow(h, 'newer', neighbours?.newer),
            previewArrow(h, 'older', neighbours?.older),
          ),
        h.span
          .attr('aria-disabled', 'true')
          .class(`${optionsClass} opacity-40`)
          .children('Options', glyph(h, 'chevronDown', 'size-4 shrink-0')),
        h.span.class(progressClass).attr('aria-disabled', 'true').children('View latest'),
      ),
    h.p
      .attr('role', retry ? 'alert' : 'status')
      .class(`${readerHintClass} tweet-reader-update`)
      .children(
        retry ? 'Refresh failed' : date ? 'Refreshing…' : 'Loading…',
        retry &&
          h.button
            .attr('type', 'button')
            .class('underline underline-offset-4')
            .on('click', retry)
            .children('Retry'),
      ),
  )

const previewArrow = <Message>(
  h: Html.H<Message>,
  direction: 'newer' | 'older',
  slug: string | null | undefined,
) =>
  slug
    ? h.a
        .attr('href', tweetHref(slug))
        .attr('aria-label', `${arrowLabel[direction]} tweet`)
        .class(arrowClass)
        .children(arrowContent(h, direction))
    : h.span
        .attr('aria-disabled', 'true')
        .class(`${arrowClass} opacity-40`)
        .children(arrowContent(h, direction))

export const NavigationArrow = (
  h: Html.H<ReaderPageMessage>,
  direction: 'newer' | 'older',
  slug: string | null | undefined,
) => {
  const content = arrowContent(h, direction)

  if (!slug)
    return h.span.attr('aria-disabled', 'true').class(`${arrowClass} opacity-40`).children(content)

  return h.a
    .ref(direction === 'newer' ? ReaderNewer : ReaderOlder)
    .attr('id', `tweet-${direction}`)
    .attr(`data-reader-${direction}`, '')
    .attr('href', tweetHref(slug))
    .attr('aria-label', `${arrowLabel[direction]} tweet`)
    .class(arrowClass)
    .children(content)
}

const ResetForm = (h: Html.H<ReaderPageMessage>, slug: string, label: string) =>
  h.form
    .attrs({ method: 'post', action: '/actions/tweet-reset' })
    .children(
      h.input.attrs({ type: 'hidden', name: 'slug', value: slug }),
      h.button.attr('type', 'submit').class('btn btn-primary').children(label),
    )

export const ReaderNavigation = (
  h: Html.H<ReaderPageMessage>,
  model: ReaderPageModel,
  slug: string,
  neighbours: MicroPostNeighboursResponse | null,
  chronological: MicroPostNeighboursResponse | null,
  checking: boolean,
  failed: boolean,
  timeline: ReadonlyArray<MicroPostTimelineMonth>,
  currentMonth: string,
) =>
  h.nav
    .attr('aria-label', 'Tweet reader')
    .class(navigationClass)
    .children(
      h.div
        .class('flex items-center gap-2')
        .children(
          NavigationArrow(h, 'newer', chronological?.newer),
          NavigationArrow(h, 'older', chronological?.older),
        ),
      h.details
        .key(slug)
        .attr('data-tweet-dock', '')
        .class('group sm:relative')
        .children(
          h.summary
            .attr('aria-label', 'Reading options')
            .class(optionsClass)
            .children('Options', glyph(h, 'chevronDown', 'size-4 shrink-0')),
          h.div
            .class(
              'tweet-reader-options absolute right-0 top-full z-30 mt-2 max-h-[min(70dvh,36rem)] w-[min(24rem,calc(100vw-2rem))] space-y-4 overflow-y-auto rounded-xl border border-border bg-background p-4 shadow-xl sm:left-0 sm:right-auto',
            )
            .children(
              h.a
                .attr('href', '/tweet/latest')
                .class('btn')
                .on('click', ReaderPageMessage.ClickedLatest())
                .children('Latest'),
              UnreadTarget.$match(nextUnread(neighbours), {
                Older: ({ slug }) =>
                  h.a
                    .attr('href', tweetHref(slug))
                    .class('btn btn-primary')
                    .attr('aria-label', 'Next unread (older)')
                    .children('Next unread · older'),
                Newer: ({ slug }) =>
                  h.a
                    .attr('href', tweetHref(slug))
                    .class('btn btn-primary')
                    .attr('aria-label', 'Next unread (newer)')
                    .children('Next unread · newer'),
                CaughtUp: () =>
                  h.div.children(
                    h.p.attr('role', 'status').children('Caught up'),
                    ResetForm(h, slug, 'Start over'),
                  ),
                Unavailable: () =>
                  h.div.children(
                    h.p
                      .attr('role', 'status')
                      .children(checking ? 'Checking unread…' : 'Unread navigation unavailable'),
                    failed &&
                      h.button
                        .attr('type', 'button')
                        .class('btn')
                        .on('click', ReaderPageMessage.ClickedRetryNavigation())
                        .children('Retry navigation'),
                  ),
              }),
              neighbours !== null &&
                h.p.attr('role', 'status').children(`${neighbours.unreadCount} unread`),
              h.form.attrs({ method: 'post', action: '/actions/tweet-random' }).children(
                h.input.attrs({ type: 'hidden', name: 'slug', value: slug }),
                h.button
                  .attr('type', 'submit')
                  .attrs({
                    disabled: UnreadTarget.$is('CaughtUp')(nextUnread(neighbours)) ? '' : undefined,
                  })
                  .class('btn')
                  .children('Surprise me'),
              ),
              h.details.children(
                h.summary.class('btn btn-quiet').children('Reset reading history…'),
                h.p.children('Mark every tweet as unread again and start from the latest.'),
                ResetForm(h, slug, 'Reset'),
              ),
              h.nav
                .attr('aria-label', 'Reading timeline')
                .children(ReaderMonthPicker(h, timeline, currentMonth)),
            ),
        ),
      h.section
        .attr('aria-label', 'Reading progress')
        .class(progressClass)
        .children(
          (neighbours?.newerUnread || model.returnSlug) &&
            h.p
              .attr('role', 'status')
              .class('sr-only')
              .children(
                neighbours?.newerUnread
                  ? 'Newer unread tweets available.'
                  : 'Your earlier place is saved for this visit.',
              ),
          chronological?.newer || neighbours?.newerUnread
            ? h.a
                .attr('href', '/tweet/latest')
                .on('click', ReaderPageMessage.ClickedLatest())
                .class(
                  'inline-flex min-h-11 items-center gap-2 text-xs text-muted-foreground no-underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                )
                .children('View latest')
            : h.span.attr('aria-disabled', 'true').class('opacity-50').children('View latest'),
          model.returnSlug &&
            h.a
              .attr('href', tweetHref(model.returnSlug))
              .class(
                'inline-flex min-h-11 items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )
              .children('Back to where I was'),
        ),
    )
