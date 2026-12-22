import { Html } from '@effect/ui/html'
import { Schema } from 'effect'

import { glyph, spotifyIcon } from '../../ui/icons'
import { SpotifyProviderMessage } from './domain'
import { SpotifyLoadRecovery } from './load-recovery'
import { SpotifyProvider } from './provider'

const ToastMessage = Schema.Union([
  SpotifyProviderMessage.cases.DismissedToast,
  SpotifyProviderMessage.cases.RequestedBrowserPlayer,
])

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
    const { toast, interactive, busy, browser } = h.reads.provider
    const failed = toast !== null && toast.failed

    const browserBar =
      browser && browser.ready && browser.deviceId !== null
        ? h.div
            .attr('data-spotify-browser-player', 'ready')
            .class('spotify-browser-bar')
            .children(
              spotifyIcon(h, 'size-4 shrink-0'),
              h.span
                .class('spotify-browser-bar-label')
                .children(
                  browser.trackName
                    ? browser.artistName
                      ? `${browser.trackName}, ${browser.artistName}`
                      : browser.trackName
                    : 'Playing Spotify in this browser',
                ),
              h.div.class('spotify-browser-bar-controls').children(
                h.button
                  .attr('type', 'button')
                  .attr(
                    'aria-label',
                    browser.paused
                      ? 'Resume browser Spotify playback'
                      : 'Pause browser Spotify playback',
                  )
                  .class('btn btn-quiet btn-icon rounded-sm')
                  .disabled(!interactive || busy)
                  .on('click', SpotifyProviderMessage.RequestedBrowserPlayer({ action: 'toggle' }))
                  .children(glyph(h, browser.paused ? 'play' : 'pause', 'size-4')),
                h.button
                  .attr('type', 'button')
                  .attr('aria-label', 'Next Spotify track')
                  .class('btn btn-quiet btn-icon rounded-sm')
                  .disabled(!interactive || busy)
                  .on('click', SpotifyProviderMessage.RequestedBrowserPlayer({ action: 'next' }))
                  .children(glyph(h, 'skipForward', 'size-4')),
                h.button
                  .attr('type', 'button')
                  .attr('aria-label', 'Disconnect browser Spotify player')
                  .class('btn btn-quiet btn-icon rounded-sm')
                  .disabled(!interactive || busy)
                  .on(
                    'click',
                    SpotifyProviderMessage.RequestedBrowserPlayer({ action: 'disconnect' }),
                  )
                  .children(glyph(h, 'close', 'size-4')),
              ),
            )
        : null

    const notice =
      toast !== null &&
      h.div
        .key(String(toast.id))
        .attr('role', failed ? 'alert' : undefined)
        .attr('data-spotify-toast', failed ? 'failed' : 'ok')
        .class(failed ? 'spotify-toast spotify-toast-failed' : 'spotify-toast')
        .children(
          h.span.class('spotify-toast-text').children(toast.text),
          toast.openUrl
            ? h.a
                .attr('href', toast.openUrl)
                .attr('target', '_blank')
                .attr('rel', 'noopener noreferrer')
                .class('btn btn-quiet')
                .children('Open in Spotify', glyph(h, 'externalLink', 'size-4'))
            : null,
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
      browserBar,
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
