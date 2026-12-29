import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

import { AppleOperation } from '../../apple-music/connection'
import { appleMusicEntityFromUrl } from '../../apple-music/entity'
import { glyph } from '../../ui/icons'
import { AppleControlMessage, AppleMessage, AppleProviderNoDeps } from './provider'

export const AppleActions = Html.component({
  name: 'AppleActions',
  props: Schema.Struct({
    url: Schema.String,
    onboarding: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: AppleControlMessage,
  reads: { apple: { owner: AppleProviderNoDeps, optional: true } },
}).make({
  init: () => null,
  update: ($, message) => $.send(AppleProviderNoDeps, message),
  view: (h) => {
    if (!h.reads.apple) return h.text('')
    const { enabled, interactive, busy, snapshot } = h.reads.apple
    const entity = appleMusicEntityFromUrl(h.props.url)

    if (!enabled || (!entity && !h.props.onboarding)) return h.text('')

    const button = (
      operation: AppleOperation,
      label: string,
      icon: 'play' | 'pause' | 'skipForward' | 'listPlus' | 'heart' | 'music',
      disabled = false,
    ) =>
      h.button
        .attr('type', 'button')
        .class('btn spotlight-action')
        .disabled(!interactive || busy || disabled)
        .on('click', AppleMessage.Requested({ operation }))
        .children(glyph(h, icon, 'size-4'), label)

    if (!snapshot.ready) return button(AppleOperation.Prepare(), 'Enable Apple Music', 'music')

    if (!snapshot.connected) return button(AppleOperation.Connect(), 'Connect Apple Music', 'music')

    if (h.props.onboarding)
      return h.p.class('text-xs text-muted-foreground').children('Apple Music connected')

    const current = entity?.id === snapshot.currentId

    return h.div
      .class('spotlight-actions')
      .attr('aria-label', 'Apple Music controls')
      .children(
        h.span.class('text-xs text-muted-foreground').children('Apple Music'),
        h.div
          .class('spotlight-action-row')
          .children(
            button(
              current && snapshot.playing
                ? AppleOperation.Pause()
                : AppleOperation.Play({ url: h.props.url }),
              current && snapshot.playing ? 'Pause' : 'Play',
              current && snapshot.playing ? 'pause' : 'play',
            ),
            current && button(AppleOperation.Next(), 'Skip', 'skipForward', !snapshot.canSkip),
            button(
              AppleOperation.Queue({ url: h.props.url }),
              'Queue',
              'listPlus',
              snapshot.currentId === null,
            ),
            button(AppleOperation.Save({ url: h.props.url }), 'Save', 'heart'),
          ),
      )
  },
})

export const AppleConnectionControls = Html.component({
  name: 'AppleConnectionControls',
  model: Schema.Null,
  message: AppleControlMessage,
  reads: { apple: { owner: AppleProviderNoDeps, optional: true } },
}).make({
  init: () => null,
  update: ($, message) => $.send(AppleProviderNoDeps, message),
  view: (h) =>
    h.reads.apple?.enabled
      ? h.section.class('space-y-3').children(
          h.h2.children('Apple Music'),
          AppleActions(h, { props: { url: '', onboarding: true } }),
          h.reads.apple.snapshot.connected &&
            h.button
              .attr('type', 'button')
              .class('btn')
              .disabled(h.reads.apple.busy)
              .on('click', AppleMessage.Requested({ operation: AppleOperation.Disconnect() }))
              .children('Disconnect Apple Music'),
        )
      : h.text(''),
})
