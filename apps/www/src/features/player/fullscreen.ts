import { Dialog } from '@effect/ui-kit'
import { Html } from '@effect/ui/html'
import { activeTracklistIndex, tracklistDisplayParts } from '@gbfm/rich-content/tracklist'
import { Predicate, Schema } from 'effect'

import { PlaybackControls } from './controls'
import { PlayerProviderMessage } from './domain'
import { FullscreenDetails } from './fullscreen-details'
import { FullscreenFooter } from './fullscreen-footer'
import { FullscreenMessage } from './fullscreen-message'
import { FullscreenReadout } from './fullscreen-readout'
import { FullscreenTracklist } from './fullscreen-tracklist'
import { TrackPlayerDrag } from './gestures'
import { Artwork, ghostButton } from './presentation'
import { PlayerProvider } from './provider'
import { Scrubber } from './scrubber'

export const FullscreenPlayer = Html.component({
  name: 'FullscreenPlayer',
  model: Schema.Struct({ tracklistOpen: Schema.Boolean }),
  message: FullscreenMessage,
  reads: { provider: PlayerProvider },
  restore: false,
}).make({
  init: () => ({ tracklistOpen: false }),
  update: ($, message) => {
    if (Predicate.isTagged(message, 'SetTracklistOpen'))
      return $.evolve({ tracklistOpen: message.open })

    // Reset only once the sheet has left, so it never rearranges itself on the way out.
    if (Predicate.isTagged(message, 'SettledFullscreen') && !message.open)
      return $.evolve({ tracklistOpen: false }).send(PlayerProvider, message)

    return $.send(PlayerProvider, message)
  },
  view: (h, local) => {
    const { snapshot, fullscreenOpen, playerOffset, playerDrag, seekPreview } = h.reads.provider
    const { transport, volume, queue } = snapshot
    const current = queue.current
    const tracklist = current?.tracklist ?? []
    const hasTracklist = tracklist.length > 0
    const tracklistOpen = hasTracklist && local.tracklistOpen
    const dormant = !fullscreenOpen && h.reads.provider.fullscreenSettled
    const activeTime = dormant ? 0 : (seekPreview?.seconds ?? transport.currentTime)
    const activeIndex = hasTracklist ? activeTracklistIndex(tracklist, activeTime) : null
    const activeEntry = activeIndex !== null ? tracklist[activeIndex] : undefined
    const paused = transport.isPlaying ? undefined : ''

    return Dialog(h, {
      props: { open: fullscreenOpen, keepMounted: true, id: 'fullscreen-player' },
      onEmit: {
        RequestedOpen: () => undefined,
        RequestedClose: () => PlayerProviderMessage.RequestedCloseFullscreen(),
        Settled: ({ open }) => PlayerProviderMessage.SettledFullscreen({ open }),
      },
      view: (dialog) =>
        dialog
          .portal(
            h.dialog
              .class('native-player-dialog player-dialog')
              .style({ minWidth: '100vw', minHeight: '100dvh' }),
          )
          ?.children(
            dialog.title(h.h2.class('sr-only')).children('Now playing'),
            dialog
              .popup(h.div.class('player-panel native-player-panel'))
              .style({ '--player-drag-y': `${playerOffset}px` })
              .attr('data-dragging', playerDrag ? '' : undefined)
              .children(
                current
                  ? h.section
                      .attr('aria-label', 'Now playing')
                      .class('player-canvas')
                      .children(
                        h.div
                          .attr('aria-hidden', 'true')
                          .attr('data-paused', paused)
                          .class('player-ambient')
                          .children(
                            Artwork(h, current.thumbnailUrl, '', 96, 'player-ambient-artwork'),
                          ),
                        h.div
                          .onMount(TrackPlayerDrag({ allowControls: false }))
                          .class('player-drag-surface player-drag-header')
                          .children(
                            h.button
                              .attr('type', 'button')
                              .attr('aria-label', 'Collapse player')
                              .onMount(TrackPlayerDrag({ allowControls: true }))
                              .on('click', PlayerProviderMessage.RequestedCloseFullscreen())
                              .class(`${ghostButton} player-drag-handle rounded-sm`)
                              .children(
                                h.span.class('player-drag-grip').attr('aria-hidden', 'true'),
                              ),
                          ),
                        h.div.class('player-viewport').children(
                          h.div
                            .class('player-deck')
                            .attr('data-tracklist-open', tracklistOpen ? '' : undefined)
                            .children(
                              h.div
                                .onMount(TrackPlayerDrag({ allowControls: false }))
                                .class('player-drag-surface player-art-stage')
                                .children(
                                  Artwork(
                                    h,
                                    current.thumbnailUrl,
                                    current.title,
                                    1280,
                                    'player-artwork',
                                  ).attr('data-paused', paused),
                                ),
                              FullscreenDetails(h, current),
                              Scrubber(h, {
                                currentTime: activeTime,
                                duration: transport.duration,
                                trackId: current.id,
                                preview: seekPreview,
                                isOpen: fullscreenOpen,
                                tracklist,
                                wide: h.reads.provider.viewport?.sm ?? null,
                              }),
                              FullscreenReadout(h, {
                                currentTime: activeTime,
                                duration: transport.duration,
                                hasTracklist,
                                tracklistOpen,
                                chapter:
                                  activeIndex !== null && activeEntry
                                    ? { index: activeIndex, ...tracklistDisplayParts(activeEntry) }
                                    : null,
                              }),
                              h.div
                                .class('player-transport')
                                .children(PlaybackControls(h, { props: {} })),
                              FullscreenFooter(h, {
                                volume,
                                tracklistCount: tracklist.length,
                                tracklistOpen,
                                queueCount: queue.tracks.length - (queue.currentIndex + 1),
                              }),
                              hasTracklist &&
                                FullscreenTracklist(h, {
                                  tracklist,
                                  activeIndex,
                                  isPlaying: transport.isPlaying,
                                  open: tracklistOpen,
                                }),
                            ),
                        ),
                      )
                  : h.p.class('player-loading').attr('role', 'status').children('Loading player…'),
              ),
          ) ?? h.text(''),
    })
  },
})
