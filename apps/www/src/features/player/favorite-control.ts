import { Command, Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Effect, Predicate, Schema, Stream } from 'effect'

import type { MembershipEntry } from '../../domain/membership'
import { glyph } from '../../ui/icons'
import { MembershipMessage, MembershipProvider, membershipKey } from '../public-actions/provider'
import { safeReturnTo } from './domain'
import { playerControl } from './presentation'
import { PlayerProvider } from './provider'

const favoriteNotice = (entry: MembershipEntry | undefined) => {
  if (entry?.status === 'unavailable') return 'Favorite status could not be loaded.'

  if (entry?.notice === 'Could not save. Try again.')
    return 'Favorite could not be saved. Try again.'

  return entry?.notice ?? null
}

export const PlayerFavoriteMessage = UiSchema.TaggedEnum({
  ChangedContext: {},
  RequestedToggleFavorite: {},
  RequestedRetryFavorite: {},
  DismissedNotice: { key: Schema.String },
})

export const WaitBeforeFavoriteNoticeDismissal = Command.make(
  'WaitBeforeFavoriteNoticeDismissal',
  {
    args: { key: Schema.String },
  },
  ({ key }) =>
    Effect.sleep('4 seconds').pipe(Effect.as(PlayerFavoriteMessage.DismissedNotice({ key }))),
)

const heartButton = `${playerControl} btn-icon player-favorite`

export const FavoriteControl = Html.component({
  name: 'FavoriteControl',
  props: Schema.Struct({
    trackId: Schema.NullOr(Schema.String),
    principalId: Schema.NullOr(Schema.String),
    principalKnown: Schema.Boolean,
    returnTo: Schema.String,
  }),
  model: Schema.Struct({
    contextKey: Schema.NullOr(Schema.String),
    noticeKey: Schema.NullOr(Schema.String),
    dismissedNoticeKey: Schema.NullOr(Schema.String),
  }),
  message: PlayerFavoriteMessage,
  restore: false,
  reads: {
    membership: {
      owner: MembershipProvider,
      onChange: () => PlayerFavoriteMessage.ChangedContext(),
    },
  },
}).make({
  init: () => ({ contextKey: null, noticeKey: null, dismissedNoticeKey: null }),
  subscriptions: ({ props }) => [
    Subscription.make(
      'favoriteTarget',
      [props.trackId ?? '', props.principalId ?? '', props.principalKnown],
      () => Stream.succeed(PlayerFavoriteMessage.ChangedContext()),
    ),
  ],
  update: ($, message) => {
    if (Predicate.isTagged(message, 'DismissedNotice'))
      return message.key === $.model.noticeKey
        ? $.evolve({ dismissedNoticeKey: message.key })
        : $.model
    const { trackId, principalId, principalKnown } = $.props
    const membership = $.reads.membership

    if (
      !trackId ||
      membership.principalId !== principalId ||
      membership.principalKnown !== principalKnown
    )
      return $.model

    const target = {
      kind: 'audio',
      id: trackId,
    } satisfies (typeof MembershipMessage.cases.RequestedMembership.Type)['target']

    const entry = membership.entries[membershipKey(target)]

    if (Predicate.isTagged(message, 'RequestedToggleFavorite')) {
      if (
        !entry ||
        entry.busy ||
        entry.revision === null ||
        !['active', 'inactive'].includes(entry.status)
      )
        return $.model

      return $.send(MembershipProvider, MembershipMessage.RequestedToggleMembership({ target }))
    }

    if (Predicate.isTagged(message, 'RequestedRetryFavorite'))
      return $.send(MembershipProvider, MembershipMessage.RequestedRetryMembership({ target }))
    const key = `${membership.generation}:${membership.principalKnown}:${membership.principalId}:${trackId}`

    if (key !== $.model.contextKey)
      return $.evolve({
        contextKey: key,
        noticeKey: null,
        dismissedNoticeKey: null,
      }).send(MembershipProvider, MembershipMessage.RequestedMembership({ target }))

    const notice = favoriteNotice(entry)

    if (!notice || !entry) return $.model
    const noticeKey = `${key}:${entry.request}:${notice}`

    if ($.model.noticeKey === noticeKey) return $.model

    return $.evolve({ noticeKey, dismissedNoticeKey: null }).run(
      WaitBeforeFavoriteNoticeDismissal.make({ key: noticeKey }),
    )
  },
  view: (h, model) => {
    const { trackId, principalId, principalKnown, returnTo } = h.props
    const membership = h.reads.membership

    if (!trackId) return h.text('')

    const matching =
      membership.principalId === principalId && membership.principalKnown === principalKnown

    const entry = matching
      ? membership.entries[membershipKey({ kind: 'audio', id: trackId })]
      : undefined

    const active = entry?.status === 'active'

    const heart = glyph(h, 'heart', `size-6 ${active ? '[&_path]:fill-current' : ''}`)

    const button = h.button.attr('type', 'button').class(heartButton)
    const label = active ? 'Remove from favorites' : 'Add to favorites'

    const control = (() => {
      if (membership.signInRequired || entry?.status === 'anonymous')
        return h.a
          .class(heartButton)
          .attr('href', `/auth/sign-in?returnTo=${encodeURIComponent(safeReturnTo(returnTo))}`)
          .attr('aria-label', 'Sign in to favorite')
          .attr('title', 'Sign in to favorite')
          .children(heart)

      if (entry?.status === 'unavailable')
        return button
          .attr('aria-label', 'Retry loading favorite')
          .attr('title', 'Retry loading favorite')
          .on('click', PlayerFavoriteMessage.RequestedRetryFavorite())
          .children(heart)

      if (entry?.status === 'active' || entry?.status === 'inactive')
        return button
          .disabled(entry.busy || entry.revision === null)
          .attr('aria-busy', String(entry.busy))
          .attr('aria-pressed', String(active))
          .attr('aria-label', label)
          .attr('title', label)
          .on('click', PlayerFavoriteMessage.RequestedToggleFavorite())
          .children(heart)

      return button
        .disabled(true)
        .attr('aria-busy', 'true')
        .attr('aria-label', 'Checking favorite')
        .children(heart)
    })()

    const notice = favoriteNotice(entry)
    const showNotice = notice && model.noticeKey && model.noticeKey !== model.dismissedNoticeKey

    return h.div.class('relative shrink-0').children(
      control,
      Boolean(showNotice) &&
        h.div
          .key(model.noticeKey ?? '')
          .attr('role', 'status')
          .attr('aria-live', 'polite')
          .attr('aria-atomic', 'true')
          .class('player-favorite-notice')
          .children(
            h.span.class('min-w-0 flex-1 py-3').children(notice ?? ''),
            h.button
              .attr('type', 'button')
              .attr('aria-label', 'Dismiss favorite notice')
              .class(`${playerControl} btn-icon`)
              .on('click', PlayerFavoriteMessage.DismissedNotice({ key: model.noticeKey ?? '' }))
              .children(glyph(h, 'close', 'size-6')),
          ),
    )
  },
})

export const PlayerFavorite = Html.component({
  name: 'PlayerFavorite',
  model: Schema.Null,
  message: Schema.Never,
  reads: { player: PlayerProvider },
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const { snapshot, principalId, principalKnown, returnTo } = h.reads.player
    const current = snapshot.queue.current

    return FavoriteControl(h, {
      props: {
        trackId: current?.slug ? current.id : null,
        principalId,
        principalKnown,
        returnTo,
      },
    })
  },
})
