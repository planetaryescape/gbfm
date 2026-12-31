import { showArtwork, tint } from './artwork-image'
import type { CanvasDefinition, CanvasTrack } from './contracts'
import { PARTS } from './contracts'
import { element, prose } from './dom'
import { rhythmLabel } from './rhythm'

export const createCover = (document: Document, track: CanvasTrack, artwork: string) => {
  const image = element(document, 'img', {
    alt: '',
    draggable: 'false',
    decoding: 'async',
    width: '230',
    height: '230',
  })

  let loaded = false

  const button = element(
    document,
    'button',
    {
      type: 'button',
      'aria-label': `Play ${track.title} by ${track.artist}${track.annotated ? ', has a note' : ''}`,
    },
    image,
  )

  const root = element(
    document,
    'div',
    { class: 'canvas-cover', 'data-track-id': track.id },
    button,
    element(
      document,
      'div',
      { class: 'canvas-caption' },
      element(document, 'b', {}, track.title),
      element(document, 'span', {}, track.artist),
    ),
  )

  if (track.observation) {
    const balance = element(document, 'div', { class: 'canvas-balance', 'aria-hidden': 'true' })

    for (const part of PARTS) {
      const segment = element(document, 'i', { class: `canvas-balance-${part}` })
      segment.style.flexGrow = String(track.share[part])
      balance.append(segment)
    }

    root.append(balance, element(document, 'p', { class: 'canvas-observation' }, track.observation))
  }

  const rhythm = rhythmLabel(track.rhythm)

  if (rhythm) {
    root.append(element(document, 'p', { class: 'canvas-rhythm-note' }, rhythm))
  }

  if (track.annotated) {
    root.append(
      element(document, 'span', { class: 'canvas-annotated', 'aria-hidden': 'true' }, '“'),
    )
  }

  const visits = element(document, 'span', {
    class: 'canvas-visits',
    'aria-hidden': 'true',
    hidden: true,
  })

  root.append(visits)

  button.style.setProperty('--canvas-tint', tint(track.rgb))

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
    showVisits: (numbers: ReadonlyArray<number>, heard: boolean) => {
      root.classList.toggle('is-heard', heard)
      visits.textContent = numbers.join(' · ')
      visits.hidden = numbers.length === 0
    },
    sendHome: () => moveTo(track.x, track.y),
    loadArtwork: () => {
      if (loaded) return
      loaded = true
      showArtwork(image, artwork)
    },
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

  if (canvas.sections.some((section) => section.area)) {
    const key = element(document, 'div', { class: 'canvas-key', 'aria-label': 'Stem colour key' })

    for (const part of PARTS) {
      key.append(
        element(
          document,
          'span',
          { class: `canvas-key-${part}` },
          part === 'vocals' ? 'Voice' : part,
        ),
      )
    }

    intro.append(key)
  }

  return [
    intro,
    ...canvas.sections.map((section) => {
      const root = passage(document, section.x, section.width)
      root.style.top = `${section.y ?? 0}px`

      if (section.area) root.classList.add('canvas-area-heading')
      root.append(
        element(document, 'h2', {}, section.title),
        ...section.body.map((paragraph) => prose(document, paragraph)),
      )

      return root
    }),
  ]
}
