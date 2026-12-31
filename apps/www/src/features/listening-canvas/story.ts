import type { CanvasDefinition, CanvasTrack } from './contracts'
import { element, prose } from './dom'

export const createStory = (
  document: Document,
  canvas: CanvasDefinition,
  artwork: (id: string) => string,
) => {
  const title = element(document, 'h1', {}, canvas.title.join(' '))

  const root = element(
    document,
    'details',
    { class: 'canvas-story', open: true },
    element(document, 'summary', {}, title),
    element(
      document,
      'div',
      { class: 'canvas-story-body' },
      prose(document, canvas.lead),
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
    ),
  )

  const noteTitle = element(document, 'h2')
  const noteBody = element(document, 'p')

  const note = element(
    document,
    'aside',
    { class: 'canvas-listening-note', hidden: true },
    noteTitle,
    noteBody,
  )

  return {
    element: root,
    note,
    showTrack: (track: CanvasTrack) => {
      noteTitle.textContent = track.title
      noteBody.textContent = track.prompt
      note.hidden = !track.prompt
      root.open = false
    },
  }
}
