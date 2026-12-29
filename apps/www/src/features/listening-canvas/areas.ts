import type { Camera } from './camera'
import type { CanvasDefinition } from './contracts'
import type { PlacedTrack } from './covers'
import { element } from './dom'

export const createAreaNavigation = (
  document: Document,
  canvas: CanvasDefinition,
  covers: ReadonlyArray<PlacedTrack>,
  camera: Camera,
  dock: HTMLElement,
  onIntro: () => void,
  signal: AbortSignal,
) => {
  const nav = element(document, 'nav', { class: 'canvas-areas', 'aria-label': 'Map areas' })
  nav.append(element(document, 'span', {}, 'Stem balance'))
  const intro = element(document, 'button', { type: 'button' }, 'About')
  intro.addEventListener('click', onIntro, { signal })
  nav.append(intro)

  for (const section of canvas.sections) {
    if (!section.area) continue
    const members = covers.filter((cover) => cover.track.area === section.area)

    if (members.length === 0) continue

    const button = element(document, 'button', { type: 'button' }, section.title)
    button.addEventListener(
      'click',
      () => {
        const left = Math.min(section.x, ...members.map((cover) => cover.x() - 150))

        const right = Math.max(
          section.x + (section.width ?? 900),
          ...members.map((cover) => cover.x() + 150),
        )

        const top = section.y ?? 0
        const bottom = Math.max(top + 200, ...members.map((cover) => cover.y() + 250))
        const { width, height } = camera.size()
        const topInset = nav.offsetHeight + 80
        const room = Math.max(1, height - dock.offsetHeight - topInset - 24)
        const zoom = Math.min(0.8, (width - 48) / (right - left), room / (bottom - top))
        camera.aim({
          x: (left + right) / 2,
          y: (top + bottom) / 2 + (dock.offsetHeight - topInset) / (2 * zoom),
          zoom,
        })
      },
      { signal },
    )
    nav.append(button)
  }

  nav.hidden = nav.children.length === 2

  return nav
}
