import { scrubberTime } from '@gbfm/player'

export const touchScrubberPoint = (
  clientX: number,
  railLeft: number,
  railWidth: number,
  duration: number,
) => {
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(railLeft) ||
    !Number.isFinite(railWidth) ||
    railWidth <= 0 ||
    !Number.isFinite(duration) ||
    duration <= 0
  )
    return null

  const x = Math.max(0, Math.min(railWidth, clientX - railLeft))
  const seconds = scrubberTime(x, railWidth, duration)

  if (!Number.isFinite(seconds)) return null

  return {
    ratio: x / railWidth,
    seconds: Math.min(duration, Math.max(0, Math.round(seconds * 10) / 10)),
  }
}
