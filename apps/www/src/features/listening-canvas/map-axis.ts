import { DRUM_ENERGY_AXIS, drumEnergyX } from './boneless/landscape'
import { element } from './dom'

const CONTRAST_FROM = 48

export const createMapAxis = (document: Document, contrast?: string) => {
  const { left, right } = DRUM_ENERGY_AXIS

  const root = element(
    document,
    'div',
    {
      class: 'canvas-map-axis',
      'aria-label': 'Estimated drum energy, from zero to one hundred percent. Square-root spacing.',
    },
    element(document, 'b', {}, 'Drum energy'),
  )

  root.style.left = `${left}px`
  root.style.width = `${right - left}px`

  for (const value of [0, 1, 2, 5, 10, 20, 50, 100]) {
    const tick = element(document, 'span', {}, `${value}%`)
    tick.style.left = `${drumEnergyX(value) - left}px`
    root.append(tick)
  }

  if (contrast !== undefined) {
    const note = element(document, 'p', { class: 'canvas-contrast' }, contrast)
    note.style.left = `${drumEnergyX(CONTRAST_FROM) - left}px`
    root.append(note)
  }

  return root
}
