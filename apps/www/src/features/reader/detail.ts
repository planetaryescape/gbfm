import { AsyncResult } from 'effect/reactivity'

import {
  AuthorRow,
  MusicCard,
  PostActions,
  PostBody,
  PostTags,
  QuoteCard,
  TweetBody,
  tweetHref,
} from './cards'
import { destination, ReaderPageMessage, type ReaderPageModel } from './contracts'
import { hasPendingVisits, initialReader, matchesReservation, visitedNeighbours } from './decisions'
import { ReaderPageDef } from './definition'
import { ReaderDate, ReaderNavigation } from './navigation'
import { monthOf } from './timeline'

export const ReaderDetail = ReaderPageDef.fragment((h, model: ReaderPageModel) => {
  const identity = h.props.principal?.id ?? 'anonymous'

  if (model.identity !== identity) model = initialReader(identity)
  const screen = h.props.screen

  if (!screen) return h.div
  const post = screen.post
  const live = matchesReservation(model, destination(h.props)) && model.current === post.slug
  const result = h.queries.neighbours
  const failed = live && AsyncResult.isFailure(result)

  const currentDestination = destination(h.props)
  const validProps = currentDestination.slug === post.slug
  const snapshot = model.navigationSnapshot

  const retained =
    live &&
    snapshot &&
    matchesReservation(model, snapshot) &&
    snapshot.generation === model.generation
      ? snapshot.neighbours
      : null

  const metadata =
    live &&
    AsyncResult.isSuccess(result) &&
    matchesReservation(model, result.value) &&
    result.value.generation === model.generation &&
    result.value.revision === model.revision &&
    result.value.refresh === model.refresh &&
    !hasPendingVisits(model)
      ? result.value.neighbours
      : null

  let initial = validProps ? h.props.neighbours : null

  if (validProps && model.current === post.slug)
    initial = visitedNeighbours(initial, post.parentPostId ? null : monthOf(post.createdAt))

  const neighbours = failed ? null : (metadata ?? retained ?? initial)
  const chronological = neighbours ?? initial
  const repliesResult = h.queries.replies

  const replies =
    live && AsyncResult.isSuccess(repliesResult) ? repliesResult.value : screen.replies

  const replyCount =
    live && AsyncResult.isSuccess(repliesResult)
      ? replies.length
      : (post.replyCount ?? replies.length)

  const random = h.props.url.searchParams.get('random')
  let readingStatus = 'loading'

  if (failed) readingStatus = 'error'
  else if (live && neighbours) readingStatus = 'ready'

  return h.div
    .attr('data-tweet-swipe', post.slug)
    .attr(
      'data-swipe-ready',
      String(
        chronological !== null && h.props.active !== false && h.props.principalKnown !== false,
      ),
    )
    .attr('data-reading-status', readingStatus)
    .class('tweet-reader-layout')
    .children(
      h.header
        .class('tweet-reader-rail space-y-4')
        .children(
          ReaderDate(h, post.createdAt, h.props.renderedAt),
          ReaderNavigation(
            h,
            model,
            post.slug,
            neighbours,
            chronological,
            !failed && (!neighbours || (live && hasPendingVisits(model))),
            failed,
            chronological?.timeline ?? model.lastTimeline,
            monthOf(post.createdAt),
          ),
        ),
      h.div
        .attr('data-reader-motion', '')
        .attr('data-tweet-motion', '')
        .class('space-y-4')
        .children(
          post.parentPostId && screen.root.id !== post.id && QuoteCard(h, screen.root),
          h.article
            .attr('data-reader-article', '')
            .class('space-y-4 rounded-lg border border-border/60 bg-card/60 p-4 shadow-sm sm:p-5')
            .children(
              post.draft &&
                h.p.attr('role', 'status').children('Draft · only visible to authorised readers'),
              TweetBody(h, screen, identity),
              PostActions(h, post, h.props.principal, replyCount),
            ),
          ReaderReplies(h, model),
          random &&
            h.p
              .attr('role', 'alert')
              .class('text-sm text-destructive')
              .children(
                random === 'exhausted'
                  ? 'Caught up. No unread tweets remain.'
                  : 'Random unread is unavailable. Try again.',
              ),
          h.props.url.searchParams.get('reset') === 'failed' &&
            h.p
              .attr('role', 'alert')
              .class('text-sm text-destructive')
              .children('Reading history could not be reset. Try again.'),
          model.current !== null &&
            model.visits[model.current] === 'failed' &&
            h.p
              .attr('role', 'alert')
              .children(
                'Reading history could not be saved. ',
                h.button
                  .attr('type', 'button')
                  .class('btn')
                  .on('click', ReaderPageMessage.ClickedRetryVisit())
                  .children('Retry saving history'),
              ),
        ),
    )
})

const ReaderReplies = ReaderPageDef.fragment((h, model: ReaderPageModel) => {
  const identity = h.props.principal?.id ?? 'anonymous'

  if (model.identity !== identity) model = initialReader(identity)
  const screen = h.props.screen

  if (!screen) return h.div
  const post = screen.post
  const live = matchesReservation(model, destination(h.props)) && model.current === post.slug
  const repliesResult = h.queries.replies

  const replies =
    live && AsyncResult.isSuccess(repliesResult) ? repliesResult.value : screen.replies

  return h.section
    .attr('id', 'replies')
    .class('scroll-mt-4 space-y-4')
    .children(
      (h.props.principal || replies.length > 0 || (post.replyCount ?? 0) > 0) &&
        h.h2.class('text-lg font-medium').children('Replies'),
      h.props.principal &&
        h.div.class('min-h-40').children(
          h.form
            .attrs({
              method: 'post',
              action: `/actions/reply?slug=${encodeURIComponent(post.slug)}`,
            })
            .class('space-y-2 rounded-lg border border-border p-3')
            .children(
              h.textarea
                .attrs({
                  name: 'content',
                  required: '',
                  placeholder: 'Write a reply…',
                  'aria-label': 'Reply',
                })
                .class('h-20 w-full border border-input bg-background p-3'),
              h.button.attr('type', 'submit').class('btn btn-primary').children('Reply'),
            ),
        ),
      (!live || AsyncResult.isInitial(repliesResult)) &&
        (post.replyCount ?? 0) > replies.length &&
        h.p.attr('role', 'status').children('Loading replies…'),
      live &&
        AsyncResult.isFailure(repliesResult) &&
        h.p.attr('role', 'alert').children('Replies are unavailable. Please reload to try again.'),
      replies.map((reply) =>
        h.article.class('space-y-3 rounded-lg border border-border p-3').children(
          AuthorRow(h, reply),
          PostBody(h, reply),
          reply.music && MusicCard(h, reply.music, h.props.principal?.id ?? 'anonymous', reply.id),
          PostTags(h, reply.tags),
          PostActions(h, reply, h.props.principal, null),
          h.a
            .attr('href', tweetHref(reply.slug))
            .class('btn btn-quiet')
            .children(reply.replyCount ? `Continue thread (${reply.replyCount})` : 'Open reply'),
        ),
      ),
    )
})
