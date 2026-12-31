import { tint } from './artwork-image'
import type { PlacedTrack } from './covers'
import { element } from './dom'

const RISE = 0.14

const FALL = 0.035

const RESTING_OPACITY = 0.12

export const createGlow = (document: Document, still: boolean) => {
  const light = element(document, 'div', { class: 'canvas-glow', 'aria-hidden': 'true' })
  let level = 0

  return {
    element: light,
    follow: (cover: PlacedTrack | null, heard: number) => {
      if (!cover) return

      const target = still ? 0 : heard
      level += (target - level) * (target > level ? RISE : FALL)
      light.style.left = `${cover.x()}px`
      light.style.top = `${cover.y()}px`
      light.style.setProperty('--canvas-glow-colour', tint(cover.track.rgb))
      light.style.opacity = String(RESTING_OPACITY + level * 0.5)
      light.style.transform = `scale(${0.8 + level * 0.35})`
    },
  }
}
