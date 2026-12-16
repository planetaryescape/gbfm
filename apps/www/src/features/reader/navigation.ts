import type { Html } from '@effect/ui/html'
import type { MicroPostNeighboursResponse, MicroPostTimelineMonth } from '@gbfm/api/navigation'

import { glyph } from '../../ui/icons'
import { tweetHref } from './cards'
import { ReaderPageMessage, type ReaderPageModel, type ReadingDisplay } from './contracts'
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

const arrowClass = 'btn h-11'

const navigationClass = 'tweet-reader-navigation relative grid items-center'

const unreadHint = 'Read the next unread tweet'

const unreadContent = <Message>(h: Html.H<Message>, count?: number) => [
  h.span
    .class('reader-unread-count tabular-nums')
    .children(count === undefined ? '' : String(count)),
  glyph(h, 'mail', 'size-5'),
]

const pendingUnread = <Message>(h: Html.H<Message>, count?: number) =>
  h.span
    .attrs({ 'aria-disabled': 'true', 'aria-description': unreadHint })
    .class('reader-option')
    .children(count === 0 ? glyph(h, 'check', 'size-5') : unreadContent(h, count))

const progressClass =
  'tweet-reader-progress flex h-11 items-center gap-3 text-xs text-muted-foreground'

const arrowLabel = { newer: 'Previous', older: 'Next' }

const arrowHint = { newer: 'Read the newer tweet · ←', older: 'Read the older tweet · →' }

const arrowLimit = { newer: 'No newer tweet', older: 'No older tweet' }

const arrowContent = <Message>(h: Html.H<Message>, direction: 'newer' | 'older') =>
  glyph(h, 'arrowRight', direction === 'newer' ? 'size-5 rotate-180' : 'size-5')

export const ReaderPreviewHeader = <Message>(
  h: Html.H<Message>,
  date: { readonly at: string; readonly renderedAt: number } | null,
  neighbours: { readonly older: string | null; readonly newer: string | null } | null = null,
  retry?: Message,
  display?: ReadingDisplay,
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
        h.span
          .class(progressClass)
          .attr('aria-hidden', 'true')
          .children(
            h.span
              .class('reader-option')
              .attr(
                'aria-description',
                display?.returnSlug
                  ? 'Return to the tweet you left'
                  : 'Jump to latest · ↑ / k · save your place',
              )
              .children(
                glyph(h, 'skipBack', display?.returnSlug ? 'size-5' : 'size-5 rotate-90'),
                display?.newerUnread &&
                  h.span
                    .attr('aria-hidden', 'true')
                    .class('reader-latest-dot size-1.5 rounded-full bg-foreground'),
              ),
          ),
        h.div
          .class('reader-arrows')
          .children(
            previewArrow(h, 'newer', neighbours?.newer),
            previewArrow(h, 'older', neighbours?.older),
          ),
        h.span
          .class('reader-unread-row')
          .attr('aria-hidden', 'true')
          .children(pendingUnread(h, display?.unreadCount)),
        h.div
          .class('reader-tools')
          .attr('aria-disabled', 'true')
          .children(
            h.span
              .class('reader-tool')
              .attr('aria-description', 'Read a random unread tweet')
              .children(glyph(h, 'shuffle', 'size-5')),
            h.span
              .class('reader-tool')
              .attr('aria-description', 'Browse tweets by month')
              .children(glyph(h, 'calendar', 'size-5')),
            h.span
              .class('reader-tool')
              .attr('aria-description', 'Mark all tweets as unread')
              .children(glyph(h, 'refresh', 'size-4')),
          ),
      ),
    retry &&
      h.p
        .attr('role', 'alert')
        .class('absolute right-0 top-0 flex h-11 items-center text-xs text-destructive')
        .children(
          h.span.class('sr-only').children('Refresh failed'),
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
        .attr('aria-description', arrowHint[direction])
        .class(arrowClass)
        .children(arrowContent(h, direction))
    : h.span
        .attr('aria-disabled', 'true')
        .attr('aria-description', 'Loading nearby tweets…')
        .class(arrowClass)
        .children(arrowContent(h, direction))

export const NavigationArrow = (
  h: Html.H<ReaderPageMessage>,
  direction: 'newer' | 'older',
  slug: string | null | undefined,
) => {
  const content = arrowContent(h, direction)

  if (!slug)
    return h.span
      .attr('aria-disabled', 'true')
      .attr('aria-description', arrowLimit[direction])
      .class(arrowClass)
      .children(content)

  return h.a
    .ref(direction === 'newer' ? ReaderNewer : ReaderOlder)
    .attr('id', `tweet-${direction}`)
    .attr(`data-reader-${direction}`, '')
    .attr('href', tweetHref(slug))
    .attr('aria-label', `${arrowLabel[direction]} tweet`)
    .attr('aria-description', arrowHint[direction])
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

const unreadLink = (
  h: Html.H<ReaderPageMessage>,
  slug: string,
  direction: 'older' | 'newer',
  count: number,
) => {
  const label = `Next unread (${direction})`

  return h.a
    .attrs({
      href: tweetHref(slug),
      'aria-label': label,
      'aria-description': unreadHint,
      'aria-describedby': 'reader-unread-total',
    })
    .class('reader-option')
    .children(
      unreadContent(h, count),
      h.span.attr('id', 'reader-unread-total').class('sr-only').children(`${count} unread tweets`),
    )
}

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
              .attrs({
                'aria-label': 'View latest',
                'aria-description': 'Jump to latest · ↑ / k · save your place',
                'aria-keyshortcuts': 'ArrowUp k',
              })
              .class('reader-option')
              .children(
                glyph(h, 'skipBack', 'size-5 rotate-90'),
                neighbours?.newerUnread &&
                  h.span
                    .attr('aria-hidden', 'true')
                    .class('reader-latest-dot size-1.5 rounded-full bg-foreground'),
              ),
          model.returnSlug &&
            model.returnSlug !== slug &&
            h.a
              .attr('href', tweetHref(model.returnSlug))
              .class('reader-option')
              .attr('aria-description', 'Return to the tweet you left')
              .attr('aria-label', 'Back to where I was')
              .children(glyph(h, 'skipBack', 'size-5')),
        ),
      h.div
        .class('reader-arrows')
        .children(
          NavigationArrow(h, 'newer', chronological?.newer),
          NavigationArrow(h, 'older', chronological?.older),
        ),
      h.div.class('reader-unread-row').children(
        checking
          ? pendingUnread(h, neighbours?.unreadCount)
          : UnreadTarget.$match(nextUnread(neighbours), {
              Older: ({ slug }) => unreadLink(h, slug, 'older', neighbours?.unreadCount ?? 0),
              Newer: ({ slug }) => unreadLink(h, slug, 'newer', neighbours?.unreadCount ?? 0),
              CaughtUp: () =>
                h.span
                  .attrs({ role: 'status', 'aria-description': 'You’ve read every tweet' })
                  .class('reader-option')
                  .children(
                    glyph(h, 'check', 'size-5'),
                    h.span.class('sr-only').children('Caught up'),
                  ),
              Unavailable: () =>
                h.div.class('flex items-center text-xs').children(
                  h.span
                    .attr('role', 'status')
                    .class('sr-only')
                    .children(checking ? 'Checking unread…' : 'Unread navigation unavailable'),
                  checking && pendingUnread(h),
                  !checking &&
                    !failed &&
                    h.span
                      .class('reader-option')
                      .attr('aria-description', 'Unread navigation unavailable')
                      .children(glyph(h, 'warning', 'size-5')),
                  failed &&
                    h.button
                      .attr('type', 'button')
                      .attr('aria-description', 'Try loading unread tweets again')
                      .class('reader-option')
                      .on('click', ReaderPageMessage.ClickedRetryNavigation())
                      .children(
                        glyph(h, 'refresh', 'size-5'),
                        h.span.class('sr-only').children('Retry navigation'),
                      ),
                ),
            }),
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
              .attrs({
                'aria-label': 'Surprise me',
                'aria-description': UnreadTarget.$is('CaughtUp')(nextUnread(neighbours))
                  ? 'No unread tweets to shuffle'
                  : 'Read a random unread tweet',
              })
              .class('reader-tool')
              .children(glyph(h, 'shuffle', 'size-5')),
          ),
          h.nav
            .attr('aria-label', 'Reading timeline')
            .children(ReaderMonthPicker(h, timeline, currentMonth)),
          h.details.attrs({ 'data-tweet-dock': '', name: 'reader-tools' }).children(
            h.summary
              .attrs({
                'aria-label': 'Reset reading history',
                'aria-description': 'Mark all tweets as unread',
              })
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
    )
