import type { Html } from '@effect/ui/html'
import type { QueueTracklistEntryType } from '@gbfm/player'

import { glyph } from '../../ui/icons'
import { PlayerProviderMessage } from './domain'
import { FullscreenLocalMessage, type FullscreenMessage } from './fullscreen-message'
import { FollowActiveTrack } from './fullscreen-mounts'
import { playerControl } from './presentation'
import { TracklistRow } from './tracklist-row'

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
            TracklistRow(h, {
              entry,
              index,
              active: activeIndex === index,
              isPlaying,
              onSelect: (seconds) => PlayerProviderMessage.RequestedSeek({ seconds }),
            }),
          ),
        ),
    )
}
