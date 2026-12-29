import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

import { AppleOperation } from '../../apple-music/connection'
import { AppleControlMessage, AppleMessage, AppleProviderNoDeps } from './provider'

export const ApplePlaylist = Html.component({
  name: 'ApplePlaylist',
  props: Schema.Struct({
    exportId: Schema.NonEmptyString,
    name: Schema.String,
    urls: Schema.Array(Schema.String),
  }),
  model: Schema.Null,
  message: AppleControlMessage,
  reads: { apple: { owner: AppleProviderNoDeps, optional: true } },
}).make({
  init: () => null,
  update: ($, message) => $.send(AppleProviderNoDeps, message),
  view: (h) => {
    if (!h.reads.apple) return h.text('')
    const { interactive, snapshot, busy, playlistAttempts } = h.reads.apple

    if (!interactive || !snapshot.connected || h.props.urls.length === 0) return h.text('')

    if (h.props.urls.length > 100)
      return h.p
        .class('text-xs text-muted-foreground')
        .children('Apple playlist export supports up to 100 linked tracks.')

    const attempted = playlistAttempts.includes(h.props.exportId)

    return h.div.class('not-prose my-4 space-y-2').children(
      h.button
        .attr('type', 'button')
        .class('btn')
        .disabled(busy || attempted)
        .on(
          'click',
          AppleMessage.Requested({
            operation: AppleOperation.CreatePlaylist({
              exportId: h.props.exportId,
              name: h.props.name,
              urls: h.props.urls,
            }),
          }),
        )
        .children(`Save ${h.props.urls.length} linked tracks as an Apple playlist`),
      h.p
        .class('text-xs text-muted-foreground')
        .children('Creates a private playlist. Only exact Apple song links are included.'),
    )
  },
})
