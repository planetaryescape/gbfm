import { showArtwork, tint } from './artwork-image'
import type { CanvasDefinition, CanvasTrack } from './contracts'
import { element, prose } from './dom'

export const createStory = (
  document: Document,
  canvas: CanvasDefinition,
  artwork: (id: string) => string,
  player: HTMLElement,
  onOpen: (id: string) => void,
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

  const relatedRow = (track: CanvasTrack) => {
    const image = element(document, 'img', { alt: '', width: '40', height: '40' })
    const frame = element(document, 'div', { class: 'canvas-art-frame' }, image)
    frame.style.setProperty('--canvas-tint', tint(track.rgb))
    showArtwork(image, artwork(track.id))

    const row = element(
      document,
      'button',
      {
        type: 'button',
        class: 'canvas-related',
        'aria-label': `Go to ${track.title} by ${track.artist}`,
      },
      frame,
      element(
        document,
        'span',
        {},
        element(document, 'b', {}, track.title),
        element(document, 'small', {}, track.artist),
      ),
      element(document, 'i', { 'aria-hidden': 'true' }, '→'),
    )

    row.addEventListener('click', () => onOpen(track.id))

    return row
  }

  const relatedTo = (track: CanvasTrack) =>
    (track.related ?? []).flatMap((id) => {
      const other = canvas.tracks.find((candidate) => candidate.id === id)

      return other ? [relatedRow(other)] : []
    })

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
      copy.replaceChildren(
        ...(track.notes ?? []).map((body) => prose(document, body)),
        ...relatedTo(track),
      )
      copy.scrollTop = 0
      about.open = false
    },
  }
}
