import type { Html } from '@effect/ui/html'

import { FullscreenLocalMessage, type FullscreenMessage } from './fullscreen-message'
import { time } from './presentation'

export const FullscreenReadout = (
  h: Html.H<FullscreenMessage>,
  options: {
    readonly currentTime: number
    readonly duration: number
    readonly hasTracklist: boolean
    readonly tracklistOpen: boolean
    readonly chapter: {
      readonly index: number
      readonly title: string
      readonly artist?: string
    } | null
  },
) => {
  const { currentTime, duration, hasTracklist, tracklistOpen, chapter } = options

  return h.div
    .class('player-readout')
    .attr('data-has-chapters', hasTracklist ? '' : undefined)
    .children(
      h.span.class('player-readout-elapsed').children(time(currentTime)),
      chapter &&
        h.button
          .attr('type', 'button')
          .attr(
            'aria-label',
            `Current track: ${chapter.title}${chapter.artist ? ` by ${chapter.artist}` : ''}. Toggle tracklist`,
          )
          .on('click', FullscreenLocalMessage.SetTracklistOpen({ open: !tracklistOpen }))
          .class('player-readout-chapter')
          .children(
            h.span
              .key(String(chapter.index))
              .class('player-readout-copy')
              .children(
                h.span.class('player-readout-title').children(chapter.title),
                chapter.artist && h.span.class('player-readout-artist').children(chapter.artist),
              ),
          ),
      h.span.class('player-readout-remaining').children(`-${time(duration - currentTime)}`),
    )
}
