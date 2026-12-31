import type { CanvasDefinition, CanvasTrack } from './contracts'
import { element, prose } from './dom'

export const createStory = (
  document: Document,
  canvas: CanvasDefinition,
  artwork: (id: string) => string,
) => {
  const name = canvas.title.join(' ')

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
      element(document, 'img', {
        src: artwork(canvas.origin.cover),
        alt: canvas.origin.alt,
        width: '88',
        height: '88',
        loading: 'lazy',
      }),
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

  const title = element(document, 'h2')
  const artist = element(document, 'p', { class: 'canvas-story-artist' })
  const copy = element(document, 'div', { class: 'canvas-story-copy' })

  const back = element(
    document,
    'button',
    { type: 'button', class: 'canvas-story-back' },
    '← About this map',
  )

  const reading = element(
    document,
    'div',
    { class: 'canvas-story-track', hidden: true },
    element(document, 'div', { 'aria-live': 'polite' }, title, artist, copy),
    back,
  )

  const root = element(
    document,
    'details',
    { class: 'canvas-story', open: true },
    element(document, 'summary', {}, element(document, 'h1', {}, name)),
    element(document, 'div', { class: 'canvas-story-body' }, intro, reading),
  )

  const showReading = (shown: boolean) => {
    root.classList.toggle('is-reading', shown)
    intro.hidden = shown
    reading.hidden = !shown
  }

  back.addEventListener('click', () => {
    showReading(false)
    root.querySelector('summary')?.focus({ preventScroll: true })
  })

  return {
    element: root,
    showTrack: (track: CanvasTrack) => {
      title.textContent = track.title
      artist.textContent = track.artist
      copy.replaceChildren(...(track.notes ?? []).map((body) => prose(document, body)))
      showReading(true)
    },
  }
}
