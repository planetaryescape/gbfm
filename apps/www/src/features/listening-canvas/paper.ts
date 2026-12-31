import type { Point } from './camera'
import { element } from './dom'

const TILE = 800

export const createPaper = (document: Document) => {
  const sheet = element(document, 'div', { class: 'canvas-paper', 'aria-hidden': 'true' })

  return {
    element: sheet,
    follow: ({ x, y }: Point) => {
      sheet.style.transform = `translate(${x % TILE}px, ${y % TILE}px)`
    },
  }
}
