import { showArtwork } from './artwork-image'
import type { CanvasDefinition, CanvasTrack } from './contracts'
import { element, prose } from './dom'

export const createStory = (
  document: Document,
  canvas: CanvasDefinition,
  artwork: (id: string) => string,
  player: HTMLElement,
) => {
  const originImage = element(document, 'img', {
    alt: canvas.origin.alt,
    width: '88',
    height: '88',
  })

  showArtwork(originImage, artwork(canvas.origin.cover))

  const intro = element(
    document,
    'div',
    { class: 'canvas-story-intro' },
    prose(document, canvas.lead),
    ...canvas.intro.map((body) => prose(document, body)),
    element(
      document,
      'div',
      { class: 'canvas-story-origin' },
      element(document, 'div', { class: 'canvas-art-frame' }, originImage),
      prose(document, canvas.origin.body),
    ),
    element(
      document,
      'details',
      { class: 'canvas-story-notes' },
      element(document, 'summary', {}, 'Notes'),
      ...canvas.sections
        .filter((section) => !section.area)
        .flatMap((section) => section.body.map((body) => prose(document, body))),
    ),
  )

  const about = element(
    document,
    'details',
    { class: 'canvas-story-about', open: true },
    element(document, 'summary', {}, element(document, 'h1', {}, canvas.title.join(' '))),
    intro,
  )

  const copy = element(document, 'div', { class: 'canvas-story-copy', 'aria-live': 'polite' })

  return {
    element: element(
      document,
      'div',
      { class: 'canvas-story' },
      element(
        document,
        'a',
        {
          class: 'canvas-back',
          href: '/editorial',
          'aria-label': 'Back to editorial',
          title: 'Back to editorial',
        },
        '←',
      ),
      about,
      player,
      copy,
    ),
    showTrack: (track: CanvasTrack) => {
      copy.replaceChildren(...(track.notes ?? []).map((body) => prose(document, body)))
      about.open = false
    },
  }
}
