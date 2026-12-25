import { UiSchema } from '@effect/ui'
import { Dialog } from '@effect/ui-kit'
import { Html } from '@effect/ui/html'
import type { QueueTracklistEntryType, QueueTrackType } from '@gbfm/player'
import {
  activeTracklistIndex,
  formatTracklistTimestamp,
  tracklistDisplayParts,
} from '@gbfm/rich-content/tracklist'
import { Predicate, Schema } from 'effect'

import { glyph } from '../../ui/icons'
import { PlaybackControls } from './controls'
import { PlayerControlMessage, PlayerProviderMessage } from './domain'
import { PlayerFavorite } from './favorite-control'
import { TrackPlayerDrag } from './gestures'
import { Artwork, ghostButton, volumeRangeClass } from './presentation'
import { PlayerProvider } from './provider'
import { Scrubber } from './scrubber'

const FullscreenLocalMessage = UiSchema.TaggedEnum({
  SetTracklistOpen: { open: Schema.Boolean },
})

const FullscreenMessage = Schema.Union([PlayerControlMessage, FullscreenLocalMessage])

type FullscreenMessage = typeof FullscreenMessage.Type

const CreatorLinks = (h: Html.H<FullscreenMessage>, track: QueueTrackType) => {
  const creators = track.creators ?? []

  if (!creators.length) return h.span('Unknown creator')

  return h.p.class('mt-1 truncate text-base text-muted-foreground').children(
    creators.flatMap((creator, index) => [
      creator.username
        ? h.a
            .key(creator.id)
            .attr('href', `/profile/${encodeURIComponent(creator.username)}`)
            .class('no-underline hover:text-foreground hover:underline')
            .children(creator.name)
        : h.span.key(creator.id).children(creator.name),
      index < creators.length - 1 ? ', ' : '',
    ]),
  )
}

const FullscreenTracklistPanel = (
  h: Html.H<FullscreenMessage>,
  options: {
    readonly tracklist: ReadonlyArray<QueueTracklistEntryType>
    readonly activeIndex: number | null
    readonly isPlaying: boolean
    readonly className: string
  },
) => {
  const { tracklist, activeIndex, isPlaying, className } = options

  return h.aside
    .attr('aria-label', 'Mix tracklist')
    .class(`player-tracklist-panel ${className}`)
    .children(
      h.header.class('player-tracklist-header').children(
        h.div
          .class('flex items-baseline gap-2 min-w-0')
          .children(
            h.h3.class('m-0 text-sm font-semibold text-foreground').children('Tracklist'),
            h.span
              .class('text-xs tabular-nums text-muted-foreground')
              .children(`${tracklist.length} tracks`),
          ),
        h.button
          .attr('type', 'button')
          .attr('aria-label', 'Close tracklist')
          .class(
            `${ghostButton} h-8 w-8 shrink-0 rounded-sm text-muted-foreground hover:text-foreground`,
          )
          .on('click', FullscreenLocalMessage.SetTracklistOpen({ open: false }))
          .children(glyph(h, 'close', 'h-4 w-4')),
      ),
      h.ol
        .class('player-tracklist-items')
        .attr('role', 'list')
        .children(
          tracklist.map((entry, index) => {
            const parts = tracklistDisplayParts(entry)
            const active = activeIndex === index
            const timestamp = entry.timestamp

            const formatted =
              timestamp !== undefined ? formatTracklistTimestamp(timestamp) : undefined

            const copy = h.span
              .class('player-tracklist-copy')
              .children(
                h.span.class('player-tracklist-title').children(parts.title),
                parts.artist && h.span.class('player-tracklist-artist').children(parts.artist),
              )

            const numberCell = h.span
              .class('player-tracklist-number')
              .attr('aria-hidden', 'true')
              .children(
                active && isPlaying
                  ? glyph(h, 'play', 'h-3 w-3')
                  : String(index + 1).padStart(2, '0'),
              )

            if (timestamp === undefined) {
              return h.li
                .key(String(index))
                .class('player-tracklist-row player-tracklist-row-static')
                .children(numberCell, copy)
            }

            const label = parts.artist
              ? `Jump to ${parts.title} by ${parts.artist} at ${formatted}`
              : `Jump to ${parts.title} at ${formatted}`

            return h.li
              .key(String(index))
              .class(
                active
                  ? 'player-tracklist-row player-tracklist-row-active'
                  : 'player-tracklist-row',
              )
              .children(
                h.button
                  .attr('type', 'button')
                  .attr('aria-label', label)
                  .attrs(active ? { 'aria-current': 'true' } : {})
                  .class('player-tracklist-jump')
                  .on('click', PlayerProviderMessage.RequestedSeek({ seconds: timestamp }))
                  .children(
                    numberCell,
                    copy,
                    h.span.class('player-tracklist-time').children(formatted ?? ''),
                  ),
              )
          }),
        ),
    )
}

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

    if (
      Predicate.isTagged(message, 'RequestedCloseFullscreen') ||
      Predicate.isTagged(message, 'RequestedCloseOverlays')
    )
      return $.evolve({ tracklistOpen: false }).send(PlayerProvider, message)

    return $.send(PlayerProvider, message)
  },
  view: (h, local) => {
    const model = h.reads.provider
    const { snapshot, fullscreenOpen, playerOffset, playerDrag, seekPreview } = model
    const current = snapshot.queue.current
    const { transport, volume, queue } = snapshot
    const muted = volume.isMuted || volume.volume === 0
    const tracklist = current?.tracklist ?? []
    const hasTracklist = tracklist.length > 0
    const tracklistOpen = hasTracklist && local.tracklistOpen
    const activeTime = seekPreview?.seconds ?? transport.currentTime
    const activeIndex = hasTracklist ? activeTracklistIndex(tracklist, activeTime) : null
    const activeEntry = activeIndex !== null ? tracklist[activeIndex] : undefined
    const activeParts = activeEntry ? tracklistDisplayParts(activeEntry) : null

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
                      .class(
                        'absolute inset-0 isolate flex flex-col overflow-hidden bg-background text-foreground',
                      )
                      .children(
                        h.div
                          .attr('aria-hidden', 'true')
                          .class('pointer-events-none absolute inset-0 -z-10 overflow-hidden')
                          .children(
                            Artwork(
                              h,
                              current.thumbnailUrl,
                              '',
                              96,
                              'size-full scale-150 object-cover opacity-60 blur-3xl saturate-150',
                            ),
                            h.div.class(
                              'absolute inset-0 bg-gradient-to-b from-background/50 via-background/75 to-background',
                            ),
                          ),
                        h.div
                          .onMount(TrackPlayerDrag({ allowControls: false }))
                          .class(
                            'player-drag-surface flex shrink-0 items-center justify-center px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] sm:p-4',
                          )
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
                        h.div
                          .class(
                            'flex min-h-0 flex-1 flex-col items-center overflow-y-auto overscroll-contain px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:justify-center sm:px-8 sm:pb-8',
                          )
                          .children(
                            h.div
                              .class(
                                tracklistOpen
                                  ? 'player-fullscreen-grid player-fullscreen-grid-split w-full max-w-5xl flex-1'
                                  : 'flex min-h-0 w-full max-w-2xl flex-1 flex-col',
                              )
                              .children(
                                h.div
                                  .class(
                                    tracklistOpen
                                      ? 'player-fullscreen-primary flex min-h-0 min-w-0 flex-col'
                                      : 'flex min-h-0 min-w-0 flex-1 flex-col',
                                  )
                                  .children(
                                    h.div
                                      .onMount(TrackPlayerDrag({ allowControls: false }))
                                      .class(
                                        tracklistOpen
                                          ? 'player-drag-surface player-art-stage player-art-stage-split mb-6 min-h-0 flex-1 items-center justify-center sm:mb-8'
                                          : 'player-drag-surface player-art-stage mb-6 flex min-h-0 flex-1 items-center justify-center sm:mb-8',
                                      )
                                      .children(
                                        Artwork(
                                          h,
                                          current.thumbnailUrl,
                                          current.title,
                                          1280,
                                          'player-artwork',
                                        ).attr('data-paused', transport.isPlaying ? undefined : ''),
                                      ),
                                    h.div.class('relative mb-5 min-w-0 shrink-0 sm:mb-8').children(
                                      h.div.class('flex items-center gap-3').children(
                                        h.div.class('min-w-0 flex-1').children(
                                          current.slug
                                            ? h.a
                                                .attr(
                                                  'href',
                                                  `/${current.type === 'track' ? 'tracks' : 'mixes'}/${encodeURIComponent(current.slug)}`,
                                                )
                                                .class(
                                                  'block truncate text-xl font-semibold leading-tight text-foreground no-underline hover:underline sm:text-2xl',
                                                )
                                                .children(current.title)
                                            : h.span
                                                .class(
                                                  'block truncate text-xl font-semibold leading-tight text-foreground sm:text-2xl',
                                                )
                                                .children(current.title),
                                          CreatorLinks(h, current),
                                          activeParts &&
                                            h.button
                                              .attr('type', 'button')
                                              .attr(
                                                'aria-label',
                                                `Current track: ${activeParts.title}${activeParts.artist ? ` by ${activeParts.artist}` : ''}. Toggle tracklist`,
                                              )
                                              .on(
                                                'click',
                                                FullscreenLocalMessage.SetTracklistOpen({
                                                  open: !tracklistOpen,
                                                }),
                                              )
                                              .class('player-now-track')
                                              .children(
                                                glyph(
                                                  h,
                                                  'disc',
                                                  'size-3.5 shrink-0 text-highlight',
                                                ),
                                                h.span
                                                  .class('truncate font-medium text-foreground')
                                                  .children(activeParts.title),
                                                activeParts.artist &&
                                                  h.span
                                                    .class('truncate text-muted-foreground')
                                                    .children(`· ${activeParts.artist}`),
                                              ),
                                        ),
                                        PlayerFavorite(h, {}),
                                      ),
                                    ),
                                    Scrubber(
                                      h,
                                      hasTracklist
                                        ? {
                                            currentTime: activeTime,
                                            duration: transport.duration,
                                            trackId: current.id,
                                            preview: seekPreview,
                                            isOpen: fullscreenOpen,
                                            tracklist,
                                          }
                                        : {
                                            currentTime: activeTime,
                                            duration: transport.duration,
                                            trackId: current.id,
                                            preview: seekPreview,
                                            isOpen: fullscreenOpen,
                                          },
                                    ),
                                    h.div
                                      .class('mb-5 shrink-0 sm:mb-8')
                                      .children(PlaybackControls(h, { props: {} })),
                                    h.div
                                      .class('flex shrink-0 items-center gap-2 sm:gap-4')
                                      .children(
                                        h.div
                                          .class('hidden min-w-0 flex-1 items-center gap-4 sm:flex')
                                          .children(
                                            h.button
                                              .attr('type', 'button')
                                              .attr(
                                                'aria-label',
                                                volume.isMuted ? 'Unmute' : 'Mute',
                                              )
                                              .class(
                                                `${ghostButton} h-9 rounded-sm px-3 text-muted-foreground hover:bg-muted hover:text-foreground`,
                                              )
                                              .on(
                                                'click',
                                                PlayerProviderMessage.RequestedToggleMute(),
                                              )
                                              .children(
                                                glyph(h, muted ? 'volumeOff' : 'volume', 'h-5 w-5'),
                                              ),
                                            h.input
                                              .attr('type', 'range')
                                              .attr('min', '0')
                                              .attr('max', '100')
                                              .value(String(volume.isMuted ? 0 : volume.volume))
                                              .attr('aria-label', 'Volume')
                                              .attr('title', `Volume: ${volume.volume}%`)
                                              .class(volumeRangeClass)
                                              .on('input', ({ value }) =>
                                                PlayerProviderMessage.RequestedVolume({
                                                  volume: Number(value),
                                                }),
                                              ),
                                            glyph(h, 'volume', 'h-5 w-5 text-muted-foreground'),
                                          ),
                                        h.div
                                          .class('ml-auto flex shrink-0 items-center gap-2')
                                          .children(
                                            hasTracklist &&
                                              h.button
                                                .attr('type', 'button')
                                                .attr('title', 'Toggle tracklist')
                                                .attr(
                                                  'aria-label',
                                                  `Tracklist (${tracklist.length})`,
                                                )
                                                .attr('aria-pressed', String(tracklistOpen))
                                                .class(
                                                  `${ghostButton} relative size-11 shrink-0 rounded-sm ${tracklistOpen ? 'bg-foreground/10 text-highlight' : 'text-muted-foreground hover:bg-foreground/10 hover:text-foreground'}`,
                                                )
                                                .on(
                                                  'click',
                                                  FullscreenLocalMessage.SetTracklistOpen({
                                                    open: !tracklistOpen,
                                                  }),
                                                )
                                                .children(
                                                  glyph(h, 'disc', 'h-5 w-5'),
                                                  h.span
                                                    .class(
                                                      'absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-sm bg-muted px-0.5 text-[10px] font-bold text-foreground',
                                                    )
                                                    .children(String(tracklist.length)),
                                                ),
                                            h.button
                                              .attr('type', 'button')
                                              .attr('title', 'Toggle queue')
                                              .attr('aria-label', `Queue (${queue.tracks.length})`)
                                              .class(
                                                `${ghostButton} relative size-11 shrink-0 rounded-sm text-muted-foreground hover:bg-foreground/10 hover:text-foreground`,
                                              )
                                              .on(
                                                'click',
                                                PlayerProviderMessage.RequestedToggleQueue(),
                                              )
                                              .children(
                                                glyph(h, 'list', 'h-6 w-6'),
                                                queue.tracks.length > 0 &&
                                                  h.span
                                                    .class(
                                                      'absolute right-0.5 top-0.5 flex h-4 min-w-4 items-center justify-center rounded-sm bg-primary px-0.5 text-[10px] font-bold text-primary-foreground',
                                                    )
                                                    .children(String(queue.tracks.length)),
                                              ),
                                          ),
                                      ),
                                  ),
                                tracklistOpen &&
                                  FullscreenTracklistPanel(h, {
                                    tracklist,
                                    activeIndex,
                                    isPlaying: transport.isPlaying,
                                    className: 'player-fullscreen-tracklist',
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
