import type { Html } from '@effect/ui/html'

import { artworkUrl, fallbackArtwork, imageSource } from '../../ui/artwork'

export const ghostButton = 'btn btn-quiet'

export const playerControl = `${ghostButton} player-control rounded-sm`

export const Artwork = <M>(
  h: Html.H<M>,
  url: string | null,
  alt: string,
  width: number,
  className: string,
) => {
  const src = artworkUrl(url || fallbackArtwork, width)

  return imageSource(h, src)
    .attr('alt', alt)
    .attr('draggable', 'false')
    .class(`artwork ${className}`)
}

export const time = (seconds: number) => {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const pad = (value: number) => value.toString().padStart(2, '0')

  return `${hours > 0 ? `${pad(hours)}:` : ''}${pad(minutes)}:${pad(Math.floor(safe % 60))}`
}
