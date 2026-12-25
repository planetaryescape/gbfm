import type { Html } from '@effect/ui/html'

import { glyph } from '../../ui/icons'
import { PlayerProviderMessage, type PlayerSnapshot } from './domain'
import { FullscreenLocalMessage, type FullscreenMessage } from './fullscreen-message'
import { RestoreTracklistToggleFocus } from './fullscreen-mounts'
import { playerControl } from './presentation'

const VolumeControl = (h: Html.H<FullscreenMessage>, volume: PlayerSnapshot['volume']) => {
  const level = volume.isMuted ? 0 : volume.volume

  return h.div.class('player-volume').children(
    h.button
      .attr('type', 'button')
      .attr('aria-label', volume.isMuted ? 'Unmute' : 'Mute')
      .class(`${playerControl} btn-icon`)
      .on('click', PlayerProviderMessage.RequestedToggleMute())
      .children(glyph(h, level === 0 ? 'volumeOff' : 'volume', 'size-6')),
    h.input
      .attr('type', 'range')
      .attr('min', '0')
      .attr('max', '100')
      .value(String(level))
      .attr('aria-label', 'Volume')
      .attr('title', `Volume: ${volume.volume}%`)
      .class('player-volume-range')
      .style({ '--level': `${level}%` })
      .on('input', ({ value }) => PlayerProviderMessage.RequestedVolume({ volume: Number(value) })),
  )
}

export const FullscreenFooter = (
  h: Html.H<FullscreenMessage>,
  options: {
    readonly volume: PlayerSnapshot['volume']
    readonly tracklistCount: number
    readonly tracklistOpen: boolean
    readonly queueCount: number
  },
) => {
  const { volume, tracklistCount, tracklistOpen, queueCount } = options

  return h.div.class('player-footer').children(
    VolumeControl(h, volume),
    tracklistCount > 0 &&
      h.button
        .attr('type', 'button')
        .attr('title', 'Toggle tracklist')
        .attr('aria-label', `Tracklist (${tracklistCount})`)
        .attr('aria-expanded', String(tracklistOpen))
        .attr('aria-controls', 'player-tracklist')
        .class(`${playerControl} player-counted`)
        .onMount(RestoreTracklistToggleFocus({ open: tracklistOpen }))
        .on('click', FullscreenLocalMessage.SetTracklistOpen({ open: !tracklistOpen }))
        .children(
          glyph(h, 'list', 'size-6'),
          h.span.class('player-counted-label').children('Tracklist'),
          h.span.class('player-count').children(String(tracklistCount)),
        ),
    h.button
      .attr('type', 'button')
      .attr('title', 'Toggle queue')
      .attr('aria-label', `Queue (${queueCount})`)
      .class(`${playerControl} player-counted player-queue-toggle`)
      .on('click', PlayerProviderMessage.RequestedToggleQueue())
      .children(
        glyph(h, 'queue', 'size-6'),
        h.span.class('player-counted-label').children('Queue'),
        queueCount > 0 && h.span.class('player-count').children(String(queueCount)),
      ),
  )
}
