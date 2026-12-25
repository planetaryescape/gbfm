import type { Html } from '@effect/ui/html'
import type { QueueTracklistEntryType } from '@gbfm/player'
import { formatTracklistTimestamp, tracklistDisplayParts } from '@gbfm/rich-content/tracklist'

import { glyph } from '../../ui/icons'
import { PlayerProviderMessage } from './domain'
import { FullscreenLocalMessage, type FullscreenMessage } from './fullscreen-message'
import { FollowActiveTrack } from './fullscreen-mounts'
import { playerControl } from './presentation'

const PlayingLevel = (h: Html.H<FullscreenMessage>) =>
  h.span.class('player-level').children(h.span(), h.span(), h.span())

const TracklistRow = (
  h: Html.H<FullscreenMessage>,
  options: {
    readonly entry: QueueTracklistEntryType
    readonly index: number
    readonly active: boolean
    readonly isPlaying: boolean
  },
) => {
  const { entry, index, active, isPlaying } = options
  const { title, artist } = tracklistDisplayParts(entry)
  const row = h.li.key(String(index)).class('player-tracklist-row')

  const cells = [
    h.span
      .class('player-tracklist-number')
      .attr('aria-hidden', 'true')
      .children(active && isPlaying ? PlayingLevel(h) : String(index + 1).padStart(2, '0')),
    h.span
      .class('player-tracklist-copy')
      .children(
        h.span.class('player-tracklist-title').children(title),
        artist && h.span.class('player-tracklist-artist').children(artist),
      ),
  ]

  if (entry.timestamp === undefined)
    return row.children(h.div.class('player-tracklist-entry').children(cells))

  const formatted = formatTracklistTimestamp(entry.timestamp)

  return row.attr('data-active', active ? '' : undefined).children(
    h.button
      .attr('type', 'button')
      .attr('aria-label', `Jump to ${title}${artist ? ` by ${artist}` : ''} at ${formatted}`)
      .attrs(active ? { 'aria-current': 'true' } : {})
      .class('player-tracklist-entry')
      .on('click', PlayerProviderMessage.RequestedSeek({ seconds: entry.timestamp }))
      .children(...cells, h.span.class('player-tracklist-time').children(formatted)),
  )
}

export const FullscreenTracklist = (
  h: Html.H<FullscreenMessage>,
  options: {
    readonly tracklist: ReadonlyArray<QueueTracklistEntryType>
    readonly activeIndex: number | null
    readonly isPlaying: boolean
    readonly open: boolean
  },
) => {
  const { tracklist, activeIndex, isPlaying, open } = options

  return h.aside
    .attr('id', 'player-tracklist')
    .attr('aria-label', 'Mix tracklist')
    .attr('inert', open ? undefined : '')
    .class('player-tracklist')
    .children(
      h.header.class('player-tracklist-header').children(
        h.h3.class('player-tracklist-heading').children('Tracklist'),
        h.span
          .class('player-count')
          .children(`${tracklist.length} ${tracklist.length === 1 ? 'track' : 'tracks'}`),
        h.button
          .attr('type', 'button')
          .attr('aria-label', 'Close tracklist')
          .class(`${playerControl} btn-icon player-tracklist-close`)
          .on('click', FullscreenLocalMessage.SetTracklistOpen({ open: false }))
          .children(glyph(h, 'close', 'size-6')),
      ),
      h.ol
        .class('player-tracklist-items')
        .attr('role', 'list')
        .attr('data-has-active', activeIndex === null ? undefined : '')
        .style({ '--active-row': String(activeIndex ?? 0) })
        .onMount(FollowActiveTrack({ activeIndex, open }))
        .children(
          tracklist.map((entry, index) =>
            TracklistRow(h, { entry, index, active: activeIndex === index, isPlaying }),
          ),
        ),
    )
}
