import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { QueueTrack } from '@gbfm/player'
import {
  activeTracklistIndex,
  formatTracklistTimestamp,
  tracklistDisplayParts,
} from '@gbfm/rich-content/tracklist'
import { Schema } from 'effect'

import { glyph } from '../../ui/icons'
import { PlayerMessage, PlayerProvider } from '../player/provider'

export const TracklistEntryProps = Schema.Struct({
  title: Schema.String,
  artist: Schema.optionalKey(Schema.String),
  timestamp: Schema.optionalKey(Schema.Number),
})

export const TracklistPlayerProps = Schema.Struct({
  track: QueueTrack,
  tracks: Schema.Array(TracklistEntryProps),
})

export const TracklistPlayerMessage = UiSchema.TaggedEnum({
  ClickedTimestamp: { seconds: Schema.Number },
})

const trackCopy = <Message>(
  h: Html.H<Message>,
  entry: { readonly title: string; readonly artist?: string },
) => {
  const parts = tracklistDisplayParts(entry)

  if (!parts.artist) return h.span.class('rich-content-track-title').children([parts.title])

  return h.span
    .class('rich-content-track-main')
    .children([
      h.span.class('rich-content-track-title').children([parts.title]),
      h.span.class('rich-content-track-artist').children([parts.artist]),
    ])
}

export const TracklistPlayer = Html.component({
  name: 'TracklistPlayer',
  props: TracklistPlayerProps,
  model: Schema.Struct({}),
  message: TracklistPlayerMessage,
  reads: { provider: { owner: PlayerProvider, optional: true } },
}).make({
  init: () => ({}),
  update: ($, message) => {
    if (!$.reads.provider?.snapshot.transport.isInitialized) return $.model

    return TracklistPlayerMessage.match(message, {
      ClickedTimestamp: ({ seconds }) =>
        $.send(
          PlayerProvider,
          PlayerMessage.RequestedPlayTrackAt({ track: $.props.track, seconds }),
        ),
    })
  },
  view: (h) => {
    const { track, tracks } = h.props
    const snapshot = h.reads.provider?.snapshot
    const ready = snapshot?.transport.isInitialized === true
    const currentMix = snapshot?.queue.current?.id === track.id
    const playing = currentMix && snapshot.transport.isPlaying

    const activeIndex =
      currentMix && snapshot ? activeTracklistIndex(tracks, snapshot.transport.currentTime) : null

    return h.ol
      .class('rich-content-tracklist rich-content-track-list not-prose')
      .attr('role', 'list')
      .attr('aria-label', 'Tracklist')
      .children(
        tracks.map((entry, index) => {
          const parts = tracklistDisplayParts(entry)

          if (entry.timestamp === undefined) {
            return h.li.children([
              h.span
                .class('rich-content-track-number')
                .attr('aria-hidden', String(true))
                .children([String(index + 1)]),
              trackCopy(h, parts),
            ])
          }

          const timestamp = entry.timestamp
          const formatted = formatTracklistTimestamp(timestamp)
          const active = activeIndex === index

          const label = parts.artist
            ? `Jump to ${parts.title} by ${parts.artist} at ${formatted}`
            : `Jump to ${parts.title} at ${formatted}`

          return h.li
            .class(
              active
                ? 'rich-content-track-item-seekable rich-content-track-item-active'
                : 'rich-content-track-item-seekable',
            )
            .children([
              h.button
                .attr('type', 'button')
                .attr('aria-label', label)
                .attrs(active ? { 'aria-current': 'true' } : {})
                .disabled(!ready)
                .class('rich-content-track-jump')
                .on('click', TracklistPlayerMessage.ClickedTimestamp({ seconds: timestamp }))
                .children([
                  h.span
                    .class('rich-content-track-number')
                    .attr('aria-hidden', String(true))
                    .children([
                      active && playing
                        ? glyph(h, 'play', 'rich-content-track-play-icon')
                        : String(index + 1),
                    ]),
                  trackCopy(h, parts),
                  h.span.class('rich-content-track-timestamp').children([formatted]),
                ]),
            ])
        }),
      )
  },
})
