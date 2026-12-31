import type { CanvasProse } from './contracts'
import type { PlacedTrack } from './covers'
import { element } from './dom'

const HOVER_MS = 160

const GAP = 14

const EDGE = 16

const PREVIEW_ID = 'canvas-note-preview'

const plainText = (body: CanvasProse) =>
  (Array.isArray(body) ? body : [body])
    .map((piece) => (piece instanceof Object ? piece.text : piece))
    .join('')

interface NotePreviewOptions {
  readonly document: Document
  readonly host: HTMLElement
  readonly covers: ReadonlyArray<PlacedTrack>
  readonly signal: AbortSignal
}

export const createNotePreview = ({ document, host, covers, signal }: NotePreviewOptions) => {
  const bubble = element(document, 'div', {
    id: PREVIEW_ID,
    class: 'canvas-note-preview',
    role: 'tooltip',
    hidden: true,
  })

  let shown: PlacedTrack | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const hide = () => {
    clearTimeout(timer)
    shown?.button.removeAttribute('aria-describedby')
    shown = null
    bubble.hidden = true
  }

  const place = (far: boolean) => {
    if (!shown) return

    bubble.classList.toggle('is-far', far)
    const frame = host.getBoundingClientRect()
    const cover = shown.button.getBoundingClientRect()
    const width = bubble.offsetWidth
    const height = bubble.offsetHeight
    const right = cover.right - frame.left + GAP
    const fits = right + width <= frame.width - EDGE
    const left = fits ? right : cover.left - frame.left - GAP - width
    const top = Math.min(cover.top - frame.top, frame.height - EDGE - height)
    bubble.style.transform = `translate(${Math.max(EDGE, left)}px, ${Math.max(EDGE, top)}px)`
  }

  const show = (cover: PlacedTrack) => {
    if (cover.element.classList.contains('is-playing')) return

    shown = cover
    cover.button.setAttribute('aria-describedby', PREVIEW_ID)
    bubble.replaceChildren(
      element(document, 'b', {}, cover.track.title),
      ...(cover.track.notes ?? []).map((body) => element(document, 'p', {}, plainText(body))),
    )
    bubble.hidden = false
  }

  for (const cover of covers) {
    if (!cover.track.annotated) continue

    cover.element.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'touch' || event.buttons > 0) return

      hide()
      timer = setTimeout(() => show(cover), HOVER_MS)
    })
    cover.element.addEventListener('pointerleave', hide)
    cover.button.addEventListener('focus', () => {
      if (!cover.button.matches(':focus-visible')) return

      hide()
      show(cover)
    })
    cover.button.addEventListener('blur', hide)
  }

  host.addEventListener('pointerdown', hide, { signal, capture: true })
  signal.addEventListener('abort', hide, { once: true })

  return { element: bubble, place, hide }
}
