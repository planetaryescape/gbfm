import type { Html } from '@effect/ui/html'
import type { QueueTracklistEntryType } from '@gbfm/player'
import {
  formatTracklistTimestamp,
  trackStreamingLinks,
  tracklistDisplayParts,
} from '@gbfm/rich-content/tracklist'

import { glyph } from '../../ui/icons'

const PlayingLevel = <Message>(h: Html.H<Message>) =>
  h.span.class('player-level').children(h.span(), h.span(), h.span())

export const TracklistRow = <Message>(
  h: Html.H<Message>,
  options: {
    readonly entry: QueueTracklistEntryType
    readonly index: number
    readonly active: boolean
    readonly isPlaying: boolean
    readonly disabled?: boolean
    readonly onSelect: (seconds: number) => Message
  },
) => {
  const { entry, index, active, isPlaying, onSelect } = options
  const timestamp = entry.timestamp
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

  const name = artist ? `${title} by ${artist}` : title

  const links = h.details
    .attr('name', 'track-links')
    .class('player-tracklist-links')
    .children(
      h.summary
        .attr('aria-label', `Find ${name} elsewhere`)
        .attr('title', 'Find this track')
        .children(glyph(h, 'externalLink', 'size-6')),
      h.ul.children(
        trackStreamingLinks(entry).map((link) =>
          h.li.key(link.label).children(
            h.a
              .attr('href', link.href)
              .attr('target', '_blank')
              .attr('rel', 'noreferrer')
              .children(
                h.span(link.label),
                !link.exact && h.span.class('player-tracklist-links-hint').children('search'),
              ),
          ),
        ),
      ),
    )

  if (timestamp === undefined)
    return row.children(h.div.class('player-tracklist-entry').children(cells), links)

  const formatted = formatTracklistTimestamp(timestamp)

  return row.attr('data-active', active ? '' : undefined).children(
    h.button
      .attr('type', 'button')
      .attr('aria-label', `Jump to ${title}${artist ? ` by ${artist}` : ''} at ${formatted}`)
      .attrs(active ? { 'aria-current': 'true' } : {})
      .class('player-tracklist-entry')
      .disabled(options.disabled === true)
      .on('click', onSelect(timestamp))
      .children(...cells, h.span.class('player-tracklist-time').children(formatted)),
    links,
  )
}
