import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

import { AppleOperation } from '../../apple-music/connection'
import { glyph } from '../../ui/icons'
import { AppleControlMessage, AppleMessage, AppleProviderNoDeps } from './provider'

export const AppleStatus = Html.component({
  name: 'AppleStatus',
  model: Schema.Null,
  message: AppleControlMessage,
  reads: { apple: AppleProviderNoDeps },
}).make({
  init: () => null,
  update: ($, message) => $.send(AppleProviderNoDeps, message),
  view: (h) => {
    const { interactive, busy, snapshot, notice, failed } = h.reads.apple

    if (!interactive || (!snapshot.currentId && !notice)) return h.text('')

    return h.aside
      .class('apple-music-status')
      .attr('aria-label', 'Apple Music')
      .children(
        snapshot.currentId &&
          h.div.class('spotify-browser-bar').children(
            h.span.class('spotify-browser-bar-label').children(snapshot.trackName || 'Apple Music'),
            h.button
              .attr('type', 'button')
              .attr('aria-label', snapshot.playing ? 'Pause Apple Music' : 'Resume Apple Music')
              .class('btn btn-quiet btn-icon')
              .disabled(busy)
              .on(
                'click',
                AppleMessage.Requested({
                  operation: snapshot.playing ? AppleOperation.Pause() : AppleOperation.Resume(),
                }),
              )
              .children(glyph(h, snapshot.playing ? 'pause' : 'play', 'size-4')),
            h.button
              .attr('type', 'button')
              .attr('aria-label', 'Next Apple Music track')
              .class('btn btn-quiet btn-icon')
              .disabled(busy || !snapshot.canSkip)
              .on('click', AppleMessage.Requested({ operation: AppleOperation.Next() }))
              .children(glyph(h, 'skipForward', 'size-4')),
          ),
        notice &&
          h.div
            .class('spotify-toast')
            .attr('role', failed ? 'alert' : 'status')
            .children(
              h.span.class('spotify-toast-text').children(notice),
              h.button
                .attr('type', 'button')
                .attr('aria-label', 'Dismiss Apple Music notice')
                .class('btn btn-quiet btn-icon')
                .on('click', AppleMessage.DismissedNotice())
                .children(glyph(h, 'close', 'size-4')),
            ),
      )
  },
})
