import { tint } from './artwork-image'
import type { PlacedTrack } from './covers'
import { element } from './dom'

const RISE = 0.2

const FALL = 0.05

const DRIFT = 0.004

const MIN_RANGE = 0.12

const RESTING_OPACITY = 0.14

export const createGlow = (document: Document, still: boolean) => {
  const light = element(document, 'div', { class: 'canvas-glow', 'aria-hidden': 'true' })
  let level = 0
  let quiet = 1
  let loud = 0

  const swell = (heard: number) => {
    quiet = heard < quiet ? heard : quiet + (heard - quiet) * DRIFT
    loud = heard > loud ? heard : loud + (heard - loud) * DRIFT

    return (heard - quiet) / Math.max(MIN_RANGE, loud - quiet)
  }

  return {
    element: light,
    follow: (cover: PlacedTrack | null, heard: number) => {
      if (!cover) return

      const target = still || heard === 0 ? 0 : swell(heard)
      level += (target - level) * (target > level ? RISE : FALL)
      light.style.left = `${cover.x()}px`
      light.style.top = `${cover.y()}px`
      light.style.setProperty('--canvas-glow-colour', tint(cover.track.rgb))
      light.style.opacity = String(RESTING_OPACITY + level * 0.34)
      light.style.transform = `scale(${0.85 + level * 0.3})`
    },
  }
}
