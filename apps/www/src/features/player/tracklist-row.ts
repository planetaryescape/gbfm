import type { Html } from '@effect/ui/html'
import type { QueueTracklistEntryType } from '@gbfm/player'
import { formatTracklistTimestamp, tracklistDisplayParts } from '@gbfm/rich-content/tracklist'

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

  if (timestamp === undefined)
    return row.children(h.div.class('player-tracklist-entry').children(cells))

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
  )
}
