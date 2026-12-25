import { Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { QueueTrack } from '@gbfm/player'
import { Predicate, Schema } from 'effect'

import { glyph } from '../../ui/icons'
import { PlayerControlMessage, PlayerProviderMessage } from './domain'
import { playerControl } from './presentation'
import { PlayerProvider } from './provider'
import { shiftHeld } from './shift-held'
import { transportStep } from './transport-step'

export const ControlsLocalMessage = UiSchema.TaggedEnum({
  ChangedShift: { held: Schema.Boolean },
})

export const PlaybackControlsProps = Schema.Struct({
  track: Schema.optional(QueueTrack),
  tracks: Schema.optional(Schema.Array(QueueTrack)),
  compact: Schema.optional(Schema.Boolean),
})

export const PlaybackControls = Html.component({
  name: 'PlaybackControls',
  props: PlaybackControlsProps,
  model: Schema.Struct({ shift: Schema.Boolean }),
  message: Schema.Union([PlayerControlMessage, ControlsLocalMessage]),
  reads: { provider: PlayerProvider },
}).make({
  init: () => ({ shift: false }),
  subscriptions: ({ props }) =>
    props.compact || props.track || props.tracks
      ? []
      : [
          Subscription.make(
            'shiftHeld',
            shiftHeld((held) => ControlsLocalMessage.ChangedShift({ held })),
          ),
        ],
  update: ($, message) => {
    if (Predicate.isTagged(message, 'ChangedShift')) return $.evolve({ shift: message.held })

    return $.send(PlayerProvider, message)
  },
  view: (h, model) => {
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

    const stepping = { tracklist: current?.tracklist, time: snapshot.transport.currentTime }
    const previous = transportStep({ ...stepping, direction: -1, queue: model.shift })
    const next = transportStep({ ...stepping, direction: 1, queue: model.shift })

    return h.div.class('flex items-center justify-center gap-6').children(
      !h.props.compact &&
        h.button
          .attr('type', 'button')
          .class(`${playerControl} player-skip text-foreground`)
          .attr('aria-label', previous.label)
          .attr('title', previous.title)
          .disabled(!current || previous.message === null)
          .on('click', previous.message ?? PlayerProviderMessage.RequestedPrevious())
          .children(glyph(h, model.shift ? 'skipBack' : 'seekBack', 'size-9')),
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
          .attr('aria-label', next.label)
          .attr('title', next.title)
          .disabled(!current || next.message === null)
          .on('click', next.message ?? PlayerProviderMessage.RequestedNext())
          .children(glyph(h, model.shift ? 'skipForward' : 'seekForward', 'size-9')),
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
