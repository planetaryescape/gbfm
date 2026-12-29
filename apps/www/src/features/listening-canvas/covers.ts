import type { CanvasDefinition, CanvasTrack } from './contracts'
import { element, prose } from './dom'

export const createCover = (document: Document, track: CanvasTrack, artwork: string) => {
  const image = element(document, 'img', { src: artwork, alt: '', draggable: 'false' })
  let retries = 0

  image.addEventListener('error', () => {
    if (retries >= 2) return

    retries += 1
    image.src = `${artwork}${artwork.includes('?') ? '&' : '?'}retry=${retries}`
  })

  const button = element(
    document,
    'button',
    { type: 'button', 'aria-label': `Play ${track.title} by ${track.artist}` },
    image,
  )

  const root = element(
    document,
    'div',
    { class: 'canvas-cover' },
    button,
    element(
      document,
      'div',
      { class: 'canvas-caption' },
      element(document, 'b', {}, track.title),
      element(document, 'span', {}, track.artist),
    ),
  )

  let x = track.x
  let y = track.y

  const moveTo = (nextX: number, nextY: number) => {
    x = nextX
    y = nextY
    root.style.left = `${x}px`
    root.style.top = `${y}px`
  }

  moveTo(x, y)

  return {
    track,
    element: root,
    button,
    x: () => x,
    y: () => y,
    moveTo,
    sendHome: () => moveTo(track.x, track.y),
  }
}

export type PlacedTrack = ReturnType<typeof createCover>

const passage = (document: Document, x: number, width: number | undefined) => {
  const root = element(document, 'section', { class: 'canvas-passage' })
  root.style.left = `${x}px`

  if (width !== undefined) root.style.width = `${width}px`

  return root
}

export const createPassages = (
  document: Document,
  canvas: CanvasDefinition,
  artwork: (id: string) => string,
) => {
  const intro = passage(document, 0, 900)

  intro.append(
    element(
      document,
      'h1',
      {},
      ...canvas.title.flatMap((line, index) =>
        index === 0 ? [line] : [document.createElement('br'), line],
      ),
    ),
    prose(document, canvas.lead),
    element(
      document,
      'div',
      { class: 'canvas-origin' },
      element(document, 'img', {
        src: artwork(canvas.origin.cover),
        alt: canvas.origin.alt,
        width: '230',
        height: '230',
      }),
      prose(document, canvas.origin.body),
    ),
    ...canvas.intro.map((paragraph) => prose(document, paragraph)),
  )

  return [
    intro,
    ...canvas.sections.map((section) => {
      const root = passage(document, section.x, section.width)
      root.append(
        element(document, 'h2', {}, section.title),
        ...section.body.map((paragraph) => prose(document, paragraph)),
      )

      return root
    }),
  ]
}
