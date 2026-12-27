import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { QueueTrack } from '@gbfm/player'
import { activeTracklistIndex, tracklistDisplayParts } from '@gbfm/rich-content/tracklist'
import { Schema } from 'effect'

import { glyph } from '../../ui/icons'
import { FollowActiveTrack } from '../player/fullscreen-mounts'
import { time } from '../player/presentation'
import { PlayerMessage, PlayerProvider } from '../player/provider'
import { DesktopScrubber, TouchScrubber } from '../player/scrubber'
import { TracklistRow } from '../player/tracklist-row'
import { ClaimPlayback } from './mix-mounts'

const MixPlayerProps = Schema.Struct({ track: QueueTrack })

const MixProgressMessage = UiSchema.TaggedEnum({ ClickedExpand: {} })

export const MixProgress = Html.component({
  name: 'MixProgress',
  props: MixPlayerProps,
  model: Schema.Null,
  message: MixProgressMessage,
  reads: { provider: { owner: PlayerProvider, optional: true } },
}).make({
  init: () => null,
  update: ($) =>
    $.reads.provider ? $.send(PlayerProvider, PlayerMessage.RequestedToggleFullscreen()) : $.model,
  view: (h) => {
    const { track } = h.props
    const snapshot = h.reads.provider?.snapshot
    const seekPreview = h.reads.provider?.seekPreview
    const live = snapshot?.queue.current?.id === track.id
    const duration = live ? snapshot.transport.duration : 0
    const covered = h.reads.provider?.fullscreenOpen && h.reads.provider.fullscreenSettled
    const currentTime = live && !covered ? snapshot.transport.currentTime : 0
    const preview = live && !covered ? (seekPreview ?? null) : null
    const activeTime = preview?.seconds ?? currentTime
    const enabled = Number.isFinite(duration) && duration > 0
    const active = live && !covered && enabled
    const tracklist = track.tracklist ?? []
    const index = live ? activeTracklistIndex(tracklist, activeTime) : null
    const entry = index === null ? undefined : tracklist[index]
    const chapter = entry ? tracklistDisplayParts(entry) : null

    const middle = live
      ? [
          chapter && h.span.key('title').class('mix-progress-title').children(chapter.title),
          chapter?.artist && h.span.key('separator').children(' · '),
          chapter?.artist &&
            h.span.key('artist').class('mix-progress-artist').children(chapter.artist),
        ]
      : [`${tracklist.length} ${tracklist.length === 1 ? 'track' : 'tracks'}`]

    const container = h.div.key(live ? 'live' : 'idle').class('mix-progress')

    return (live ? container.onMount(ClaimPlayback()) : container).children(
      h.div.class('mix-progress-rail').children(
        DesktopScrubber(h, { props: { currentTime, duration, tracklist } }),
        TouchScrubber(h, {
          props: {
            currentTime,
            duration,
            trackId: track.id,
            preview,
            tracklist,
            active,
          },
        }),
        h.button
          .attr('type', 'button')
          .attr('aria-label', 'Open full player')
          .attr('title', 'Open full player')
          .disabled(!live)
          .class('btn btn-quiet btn-icon player-control rounded-sm')
          .on('click', MixProgressMessage.ClickedExpand())
          .children(glyph(h, 'expand', 'size-6')),
      ),
      h.div
        .class('mix-progress-readout')
        .children(
          h.span(live ? time(activeTime) : '--:--'),
          h.span.class('mix-progress-chapter').children(...middle),
          h.span(live ? `-${time(Math.max(0, duration - activeTime))}` : '--:--'),
        ),
    )
  },
})

const MixTracklistMessage = UiSchema.TaggedEnum({
  ClickedTimestamp: { seconds: Schema.Number },
})

export const MixTracklist = Html.component({
  name: 'MixTracklist',
  props: MixPlayerProps,
  model: Schema.Null,
  message: MixTracklistMessage,
  reads: { provider: { owner: PlayerProvider, optional: true } },
}).make({
  init: () => null,
  update: ($, message) => {
    if (!$.reads.provider?.snapshot.transport.isInitialized) return $.model

    return $.send(
      PlayerProvider,
      PlayerMessage.RequestedPlayTrackAt({ track: $.props.track, seconds: message.seconds }),
    )
  },
  view: (h) => {
    const { track } = h.props
    const tracklist = track.tracklist ?? []
    const snapshot = h.reads.provider?.snapshot
    const current = snapshot?.queue.current?.id === track.id

    const activeIndex = current
      ? activeTracklistIndex(tracklist, snapshot.transport.currentTime)
      : null

    return h.aside
      .attr('aria-label', 'Tracklist')
      .class('mix-tracklist')
      .children(
        h.header
          .class('mix-tracklist-header')
          .children(
            h.h2.class('player-tracklist-heading').children('Tracklist'),
            h.span
              .class('player-count')
              .children(`${tracklist.length} ${tracklist.length === 1 ? 'track' : 'tracks'}`),
          ),
        h.ol
          .class('player-tracklist-items')
          .attr('role', 'list')
          .attr('data-has-active', activeIndex === null ? undefined : '')
          .style({ '--active-row': String(activeIndex ?? 0) })
          .onMount(FollowActiveTrack({ activeIndex, open: true }))
          .children(
            tracklist.map((entry, index) =>
              TracklistRow(h, {
                entry,
                index,
                active: activeIndex === index,
                isPlaying: current && snapshot.transport.isPlaying,
                disabled: snapshot?.transport.isInitialized !== true,
                onSelect: (seconds) => MixTracklistMessage.ClickedTimestamp({ seconds }),
              }),
            ),
          ),
      )
  },
})
