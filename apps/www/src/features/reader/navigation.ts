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

const arrowClass = 'btn size-11'

const navigationClass = 'tweet-reader-navigation relative flex shrink-0 items-center gap-x-1'

export const readerHintClass =
  'tweet-reader-hint absolute right-0 top-0 flex h-11 items-center justify-end text-xs text-muted-foreground'

const progressClass =
  'tweet-reader-progress flex h-11 items-center gap-3 text-xs text-muted-foreground'

const arrowLabel = { newer: 'Previous', older: 'Next' }

const arrowContent = <Message>(h: Html.H<Message>, direction: 'newer' | 'older') =>
  glyph(h, 'arrowRight', direction === 'newer' ? 'size-5 rotate-180' : 'size-5')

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
        h.div
          .class('reader-tools')
          .attr('aria-disabled', 'true')
          .children(
            h.span.class('reader-tool').children(glyph(h, 'shuffle', 'size-5')),
            h.span.class('reader-tool').children(glyph(h, 'calendar', 'size-5')),
            h.span.class('reader-tool').children(glyph(h, 'refresh', 'size-4')),
          ),
        h.span.class(progressClass).attr('aria-disabled', 'true').children('View latest'),
        h.span.class('reader-unread-row').attr('aria-disabled', 'true').children('Next unread'),
      ),
    h.p
      .attr('role', retry ? 'alert' : 'status')
      .class(`${readerHintClass} tweet-reader-update`)
      .children(
        retry && h.span.class('sr-only').children('Refresh failed'),
        !retry && (date ? 'Refreshing…' : 'Loading…'),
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
        .attr('title', `${arrowLabel[direction]} tweet`)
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
    .attr('title', `${arrowLabel[direction]} tweet`)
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
      h.div.class('reader-unread-row').children(
        UnreadTarget.$match(nextUnread(neighbours), {
          Older: ({ slug }) =>
            h.a
              .attr('href', tweetHref(slug))
              .class('reader-option')
              .attr('aria-label', 'Next unread (older)')
              .children('Next unread', glyph(h, 'arrowRight', 'size-4')),
          Newer: ({ slug }) =>
            h.a
              .attr('href', tweetHref(slug))
              .class('reader-option')
              .attr('aria-label', 'Next unread (newer)')
              .children('Next unread', glyph(h, 'arrowRight', 'size-4 rotate-180')),
          CaughtUp: () => h.span.attr('role', 'status').children('Caught up'),
          Unavailable: () =>
            h.div.class('flex items-center text-xs').children(
              h.span
                .attr('role', 'status')
                .class(failed ? 'sr-only' : '')
                .children(checking ? 'Checking unread…' : 'Unread navigation unavailable'),
              failed &&
                h.button
                  .attr('type', 'button')
                  .class('reader-option')
                  .on('click', ReaderPageMessage.ClickedRetryNavigation())
                  .children('Retry navigation'),
            ),
        }),
        neighbours !== null &&
          neighbours.unreadCount > 0 &&
          h.span
            .attr('role', 'status')
            .class('tabular-nums text-muted-foreground')
            .children(String(neighbours.unreadCount), h.span.class('sr-only').children(' unread')),
      ),
      h.div
        .key(slug)
        .class('reader-tools')
        .children(
          h.form.attrs({ method: 'post', action: '/actions/tweet-random' }).children(
            h.input.attrs({ type: 'hidden', name: 'slug', value: slug }),
            h.button
              .attr('type', 'submit')
              .attrs({
                disabled: UnreadTarget.$is('CaughtUp')(nextUnread(neighbours)) ? '' : undefined,
              })
              .attrs({ 'aria-label': 'Surprise me', title: 'Surprise me' })
              .class('reader-tool')
              .children(glyph(h, 'shuffle', 'size-5')),
          ),
          h.nav
            .attr('aria-label', 'Reading timeline')
            .children(ReaderMonthPicker(h, timeline, currentMonth)),
          h.details.attrs({ 'data-tweet-dock': '', name: 'reader-tools' }).children(
            h.summary
              .attr('title', 'Reset reading history')
              .class('reader-tool')
              .children(
                glyph(h, 'refresh', 'size-4'),
                h.span.class('sr-only').children('Reset reading history…'),
              ),
            h.div
              .class('reader-panel space-y-3 text-sm')
              .children(
                h.p.children('Mark every tweet as unread again and start from the latest.'),
                ResetForm(h, slug, 'Reset'),
              ),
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
          (!model.returnSlug || model.returnSlug === slug) &&
            h.a
              .attr('href', '/tweet/latest')
              .on('click', ({ ctrl, meta, shift, alt }) =>
                ctrl || meta || shift || alt ? undefined : ReaderPageMessage.ClickedLatest(),
              )
              .class(
                'inline-flex min-h-11 items-center gap-2 text-xs text-muted-foreground no-underline hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )
              .children(
                'View latest',
                neighbours?.newerUnread &&
                  h.span.attr('aria-hidden', 'true').class('size-1.5 rounded-full bg-foreground'),
              ),
          model.returnSlug &&
            model.returnSlug !== slug &&
            h.a
              .attr('href', tweetHref(model.returnSlug))
              .class(
                'inline-flex min-h-11 items-center text-xs text-muted-foreground underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              )
              .attr('aria-label', 'Back to where I was')
              .children('Go back'),
        ),
    )
