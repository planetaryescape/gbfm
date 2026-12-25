import { Html } from '@effect/ui/html'
import { QueueTrack } from '@gbfm/player'
import { Schema } from 'effect'

import { glyph } from '../../ui/icons'
import { PlayerControlMessage, PlayerProviderMessage } from './domain'
import { playerControl } from './presentation'
import { PlayerProvider } from './provider'

export const PlaybackControlsProps = Schema.Struct({
  track: Schema.optional(QueueTrack),
  tracks: Schema.optional(Schema.Array(QueueTrack)),
  compact: Schema.optional(Schema.Boolean),
})

export const PlaybackControls = Html.component({
  name: 'PlaybackControls',
  props: PlaybackControlsProps,
  model: Schema.Null,
  message: PlayerControlMessage,
  reads: { provider: PlayerProvider },
}).make({
  init: () => null,
  update: ($, message) => $.send(PlayerProvider, message),
  view: (h) => {
    const snapshot = h.reads.provider.snapshot
    const current = snapshot.queue.current
    const track = h.props.track
    const tracks = h.props.tracks
    const matching = track ? current?.id === track.id : current !== null
    const playing = matching && snapshot.transport.isPlaying
    const play = PlayerProviderMessage.RequestedTogglePlayPause()

    const button = h.button
      .attr('type', 'button')
      .class('btn btn-primary')
      .attr('aria-label', playing ? 'Pause' : 'Play')

    if (track && !matching) {
      return h.div.class('flex items-center gap-2').children(
        button
          .on('click', PlayerProviderMessage.RequestedPlayTrack({ track }))
          .children(glyph(h, 'play', 'size-5'), 'Play'),
        h.button
          .attr('type', 'button')
          .class('btn')
          .attr('aria-label', 'Add to queue')
          .on('click', PlayerProviderMessage.RequestedEnqueue({ track }))
          .children(glyph(h, 'listPlus', 'size-5'), 'Add to queue'),
      )
    }

    if (tracks)
      return h.div.class('flex items-center gap-2').children(
        button
          .disabled(tracks.length === 0)
          .on('click', PlayerProviderMessage.RequestedPlayAll({ tracks }))
          .children(glyph(h, 'play', 'size-5'), 'Play all'),
        h.button
          .attr('type', 'button')
          .class('btn')
          .disabled(tracks.length === 0)
          .on('click', PlayerProviderMessage.RequestedEnqueueAll({ tracks }))
          .children(glyph(h, 'listPlus', 'size-5'), 'Add all to queue'),
      )

    return h.div.class('flex items-center justify-center gap-6').children(
      !h.props.compact &&
        h.button
          .attr('type', 'button')
          .class(`${playerControl} player-skip text-foreground`)
          .attr('aria-label', 'Previous track')
          .disabled(!current)
          .on('click', PlayerProviderMessage.RequestedPrevious())
          .children(glyph(h, 'skipBack', 'size-9')),
      button
        .class('btn btn-primary player-primary-control')
        .disabled(!current)
        .on('click', play)
        .children(
          h.span
            .key(playing ? 'pause' : 'play')
            .class('player-primary-glyph')
            .children(glyph(h, playing ? 'pause' : 'play', 'size-12')),
        ),
      !h.props.compact &&
        h.button
          .attr('type', 'button')
          .class(`${playerControl} player-skip text-foreground`)
          .attr('aria-label', 'Next track')
          .disabled(!current)
          .on('click', PlayerProviderMessage.RequestedNext())
          .children(glyph(h, 'skipForward', 'size-9')),
      track &&
        h.button
          .attr('type', 'button')
          .class('btn')
          .attr('aria-label', 'Add to queue')
          .on('click', PlayerProviderMessage.RequestedEnqueue({ track }))
          .children(glyph(h, 'listPlus', 'size-5')),
    )
  },
})
