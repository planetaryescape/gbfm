import { byPart, PART_NAMES, PARTS, type ByPart, type Part } from './contracts'
import type { Deck } from './deck'
import { element } from './dom'
import type { LoopRegion } from './loop'
import type { CanvasRhythm } from './rhythm'

const DRAG_SLOP = 6

const BAR = 4

interface Drag {
  readonly x: number
  readonly from: number
  readonly to: number | null
}

const span = ({ from, to }: Drag): LoopRegion | null =>
  to === null ? null : [Math.min(from, to), Math.max(from, to)]

export const createLanes = (document: Document, deck: Deck) => {
  const muted = new Set<Part>()
  let solo: Part | null = null
  let drag: Drag | null = null
  let peaks: ByPart<ReadonlyArray<number>> | null = null
  let previewMode = false
  let rhythm: CanvasRhythm | undefined

  const audible = (part: Part) => (solo === null ? !muted.has(part) : solo === part)

  const rows = byPart((part) => {
    const share = element(document, 'span')

    const toggle = element(
      document,
      'button',
      { type: 'button', class: 'canvas-part' },
      element(document, 'span', {}, PART_NAMES[part]),
      share,
    )

    const only = element(
      document,
      'button',
      { type: 'button', class: 'canvas-solo', 'aria-label': `Solo ${PART_NAMES[part]}` },
      'Solo',
    )

    const wave = element(document, 'canvas', { 'aria-hidden': 'true' })

    return { part, share, toggle, only, wave }
  })

  const previewWave = element(document, 'canvas', { 'aria-hidden': 'true' })

  const previewRow = element(
    document,
    'div',
    { class: 'canvas-lane canvas-lane-preview', hidden: true },
    element(document, 'span', { class: 'canvas-part' }, 'Preview clip'),
    previewWave,
  )

  const laneElements = byPart((part) =>
    element(
      document,
      'div',
      { class: 'canvas-lane' },
      rows[part].toggle,
      rows[part].only,
      rows[part].wave,
    ),
  )

  const paintWave = (wave: HTMLCanvasElement, levels: ReadonlyArray<number>, on: boolean) => {
    const context = wave.getContext('2d')

    if (!context) return

    const ratio = Math.min(2, wave.ownerDocument.defaultView?.devicePixelRatio ?? 1)
    const width = wave.clientWidth
    const height = wave.clientHeight

    if (wave.width !== Math.round(width * ratio) || wave.height !== Math.round(height * ratio)) {
      wave.width = Math.round(width * ratio)
      wave.height = Math.round(height * ratio)
    }

    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const length = deck.length()
    const held = (drag && span(drag)) ?? deck.region()

    const hasGrid = rhythm?.status === 'candidate' || (rhythm?.pulseOptions?.length ?? 0) > 1

    if (rhythm && hasGrid && length > 0) {
      context.fillStyle = '#e0ba72'
      context.globalAlpha = 0.3

      for (const beat of rhythm.beats) {
        if (beat > length) continue

        context.fillRect((beat / length) * width, height - 6, 1, 6)
      }

      context.globalAlpha = 0.55

      for (const downbeat of rhythm.downbeats) {
        if (downbeat > length) continue
        context.fillRect((downbeat / length) * width, 0, 1, height)
      }
    }

    if (held) {
      context.globalAlpha = 1
      context.fillStyle = '#2f6fd0'
      context.fillRect(
        (held[0] / length) * width,
        0,
        ((held[1] - held[0]) / length) * width,
        height,
      )
    }

    const count = Math.min(levels.length, Math.floor(width / BAR))
    const played = deck.time() / length
    context.fillStyle = '#f4f6fa'

    for (let index = 0; index < count; index++) {
      const first = Math.floor((index * levels.length) / count)
      const last = Math.max(first + 1, Math.floor(((index + 1) * levels.length) / count))
      const bar = Math.max(1, Math.max(...levels.slice(first, last)) * height)
      const heard = index / count < played ? 1 : 0.4
      context.globalAlpha = on ? heard : 0.13
      context.fillRect(
        (index * width) / count,
        (height - bar) / 2,
        Math.max(1, width / count - 1.5),
        bar,
      )
    }
  }

  const paint = (part: Part) => {
    const levels = peaks?.[part] ?? []

    paintWave(rows[part].wave, levels, audible(part))
  }

  const paintPreview = () => {
    const levels = peaks?.other ?? []

    paintWave(previewWave, levels, true)
  }

  const draw = () => {
    if (previewMode) paintPreview()
    else PARTS.forEach(paint)
  }

  const sync = () => {
    for (const part of PARTS) {
      rows[part].toggle.setAttribute('aria-pressed', String(audible(part)))
      rows[part].only.setAttribute('aria-pressed', String(solo === part))
    }

    draw()
  }

  const changed = () => {
    deck.setAudible(audible)

    if (!deck.looping()) deck.setLoop(true)

    sync()
  }

  const bindWave = (wave: HTMLCanvasElement) => {
    const secondsAt = (event: PointerEvent) => {
      const box = wave.getBoundingClientRect()

      return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * deck.length()
    }

    wave.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return

      wave.setPointerCapture(event.pointerId)
      drag = { x: event.clientX, from: secondsAt(event), to: null }
    })
    wave.addEventListener('pointermove', (event) => {
      if (!drag || (drag.to === null && Math.abs(event.clientX - drag.x) < DRAG_SLOP)) return

      drag = { ...drag, to: secondsAt(event) }
      draw()
    })
    wave.addEventListener('pointerup', () => {
      const finished = drag
      drag = null

      if (!finished) return

      if (finished.to !== null) {
        deck.loopBetween(finished.from, finished.to)
        draw()

        return
      }

      const region = deck.region()

      if (region && (finished.from < region[0] || finished.from > region[1]))
        deck.setLoop(true, null)

      deck.seek(finished.from)
    })
    wave.addEventListener('pointercancel', () => {
      drag = null
      draw()
    })
  }

  for (const { part, toggle, only, wave } of PARTS.map((part) => rows[part])) {
    toggle.addEventListener('click', () => {
      if (solo !== null) {
        solo = null
        muted.clear()
      } else if (muted.has(part)) muted.delete(part)
      else muted.add(part)

      changed()
    })
    only.addEventListener('click', () => {
      solo = solo === part ? null : part
      changed()
    })
    bindWave(wave)
  }

  bindWave(previewWave)

  return {
    element: element(
      document,
      'div',
      { class: 'canvas-lanes' },
      ...PARTS.map((part) => laneElements[part]),
      previewRow,
    ),
    show: (
      share: ByPart<number>,
      levels: ByPart<ReadonlyArray<number>> | null,
      preview = false,
      timing?: CanvasRhythm,
    ) => {
      muted.clear()
      solo = null
      peaks = levels
      previewMode = preview
      rhythm = timing
      deck.setAudible(audible)

      for (const part of PARTS) {
        laneElements[part].hidden = preview
        rows[part].share.textContent = share[part] < 1 ? '<1%' : `${Math.round(share[part])}%`
      }

      previewRow.hidden = !preview
      sync()
    },
    setPeaks: (levels: ByPart<ReadonlyArray<number>> | null) => {
      peaks = levels
      draw()
    },
    draw,
  }
}

export type Lanes = ReturnType<typeof createLanes>
