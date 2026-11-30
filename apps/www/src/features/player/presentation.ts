import type { Html } from '@effect/ui/html'

import { artworkUrl, fallbackArtwork, imageSource } from '../../ui/artwork'

export const ghostButton = 'btn btn-quiet'

export const progressRangeClass =
  'h-2 w-full cursor-pointer appearance-none rounded-none bg-muted accent-primary [&::-webkit-slider-thumb]:h-6 [&::-webkit-slider-thumb]:w-6 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-none [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-lg [&::-moz-range-thumb]:h-6 [&::-moz-range-thumb]:w-6 [&::-moz-range-thumb]:rounded-none [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary'

export const volumeRangeClass =
  'h-2 flex-1 cursor-pointer appearance-none rounded-none bg-muted accent-primary [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-none [&::-webkit-slider-thumb]:bg-primary [&::-webkit-slider-thumb]:shadow-lg [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-none [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-primary'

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
