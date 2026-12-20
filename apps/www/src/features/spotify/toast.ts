import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

import { glyph } from '../../ui/icons'
import { SpotifyProviderMessage } from './domain'
import { SpotifyLoadRecovery } from './load-recovery'
import { SpotifyProvider } from './provider'

const ToastMessage = SpotifyProviderMessage.cases.DismissedToast

export const SpotifyToast = Html.component({
  name: 'SpotifyToast',
  model: Schema.Null,
  message: ToastMessage,
  restore: false,
  reads: { provider: SpotifyProvider },
}).make({
  init: () => null,
  update: ($, message) => $.send(SpotifyProvider, message),
  view: (h) => {
    const { toast, interactive, busy } = h.reads.provider
    const failed = toast !== null && toast.failed

    const notice =
      toast !== null &&
      h.div
        .key(String(toast.id))
        .attr('role', failed ? 'alert' : undefined)
        .attr('data-spotify-toast', failed ? 'failed' : 'ok')
        .class(failed ? 'spotify-toast spotify-toast-failed' : 'spotify-toast')
        .children(
          h.span.class('spotify-toast-text').children(toast.text),
          toast.recovery === 'reload'
            ? SpotifyLoadRecovery(h, { props: { interactive, busy } })
            : null,
          h.button
            .attr('type', 'button')
            .attr('aria-label', 'Dismiss Spotify notice')
            .class('btn btn-quiet btn-icon rounded-sm')
            .on('click', SpotifyProviderMessage.DismissedToast({ id: toast.id }))
            .children(glyph(h, 'close', 'size-4')),
        )

    return h.div.class('spotify-toast-host').children(
      h.div
        .attr('role', 'status')
        .attr('aria-atomic', 'true')
        .attr('data-spotify-toast-region', 'status')
        .class('spotify-toast-region')
        .children(failed ? null : notice),
      failed ? notice : null,
    )
  },
})
