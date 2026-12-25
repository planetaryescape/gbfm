import type { Html } from '@effect/ui/html'
import type { QueueTrackType } from '@gbfm/player'

import { PlayerFavorite } from './favorite-control'
import type { FullscreenMessage } from './fullscreen-message'

const Creators = (h: Html.H<FullscreenMessage>, track: QueueTrackType) => {
  const creators = track.creators ?? []

  return h.p.class('player-creators').children(
    creators.length === 0
      ? 'Unknown creator'
      : creators.flatMap((creator, index) => [
          creator.username
            ? h.a
                .key(creator.id)
                .attr('href', `/profile/${encodeURIComponent(creator.username)}`)
                .children(creator.name)
            : h.span.key(creator.id).children(creator.name),
          index < creators.length - 1 ? ', ' : '',
        ]),
  )
}

export const FullscreenDetails = (h: Html.H<FullscreenMessage>, track: QueueTrackType) =>
  h.div.class('player-details').children(
    h.div.class('min-w-0 flex-1').children(
      track.slug
        ? h.a
            .attr(
              'href',
              `/${track.type === 'track' ? 'tracks' : 'mixes'}/${encodeURIComponent(track.slug)}`,
            )
            .class('player-title')
            .children(track.title)
        : h.span.class('player-title').children(track.title),
      Creators(h, track),
    ),
    PlayerFavorite(h, {}),
  )
