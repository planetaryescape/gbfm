import { byPart, PART_NAMES, PARTS, type ByPart, type Part } from './contracts'
import type { Deck } from './deck'
import { element } from './dom'
import type { LoopGrip, LoopRegion } from './loop'
import type { CanvasRhythm } from './rhythm'
import { timelineTicks } from './timeline'

const DRAG_SLOP = 6

const GRIP_REACH = 10

const TOUCH_REACH = 16

const BAR = 3

interface Adjustment {
  readonly grip: LoopGrip
  readonly origin: number
  readonly x: number
  readonly from: number
  readonly moved: boolean
}

interface Drag {
  readonly x: number
  readonly from: number
  readonly to: number | null
}

const span = ({ from, to }: Drag): LoopRegion | null =>
  to === null ? null : [Math.min(from, to), Math.max(from, to)]

export const createLanes = (document: Document, deck: Deck, onChange: () => void = () => {}) => {
  const muted = new Set<Part>()
  let solo: Part | null = null
  let drag: Drag | null = null
  let adjusting: Adjustment | null = null
  let peaks: ByPart<ReadonlyArray<number>> | null = null
  let previewMode = false
  let rhythm: CanvasRhythm | undefined

  const audible = (part: Part) => (solo === null ? !muted.has(part) : solo === part)

  const rows = byPart((part) => {
    const share = element(document, 'span')
    const key = String(PARTS.indexOf(part) + 1)

    const toggle = element(
      document,
      'button',
      {
        type: 'button',
        class: 'btn btn-quiet canvas-part',
        'aria-label': `Toggle ${PART_NAMES[part]}`,
        'aria-keyshortcuts': key,
        title: `Toggle ${PART_NAMES[part]} (${key})`,
      },
      element(
        document,
        'span',
        {},
        element(document, 'kbd', { 'aria-hidden': 'true' }, key),
        PART_NAMES[part],
      ),
      share,
    )

    const only = element(
      document,
      'button',
      {
        type: 'button',
        class: 'btn btn-quiet canvas-solo',
        'aria-label': `Solo ${PART_NAMES[part]}`,
        'aria-keyshortcuts': `Shift+${key}`,
        title: `Solo ${PART_NAMES[part]} (Shift+${key})`,
      },
      'Solo',
    )

    const wave = element(document, 'canvas', { 'aria-hidden': 'true' })

    return { part, share, toggle, only, wave }
  })

  const previewWave = element(document, 'canvas', { 'aria-hidden': 'true' })
  const ruler = element(document, 'canvas', { class: 'canvas-ruler', 'aria-hidden': 'true' })
  const rulerLabel = element(document, 'span', { class: 'canvas-ruler-label' }, 'Time')

  const rulerRow = element(
    document,
    'div',
    { class: 'canvas-lane canvas-ruler-row' },
    rulerLabel,
    ruler,
  )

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
      { class: `canvas-lane canvas-lane-${part}` },
      rows[part].toggle,
      rows[part].only,
      rows[part].wave,
    ),
  )

  const brace = (): LoopRegion | null =>
    deck.looping() ? (deck.region() ?? [0, deck.length()]) : null

  const paintWave = (wave: HTMLCanvasElement, levels: ReadonlyArray<number>, on: boolean) => {
    const context = wave.getContext('2d')

    if (!context) return

    const ratio = Math.min(2, wave.ownerDocument.defaultView?.devicePixelRatio ?? 1)
    const width = wave.clientWidth
    const height = wave.clientHeight
    const style = document.defaultView?.getComputedStyle(wave)
    const color = style?.color ?? 'currentColor'
    const foreground = style?.getPropertyValue('--foreground').trim() || color

    if (wave.width !== Math.round(width * ratio) || wave.height !== Math.round(height * ratio)) {
      wave.width = Math.round(width * ratio)
      wave.height = Math.round(height * ratio)
    }

    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const length = deck.length()
    const held = (drag && span(drag)) ?? deck.region()

    for (const tick of timelineTicks(length, width, rhythm)) {
      if (tick.kind === 'second' && rhythm?.bpm) continue
      context.fillStyle = foreground
      context.globalAlpha = tick.kind === 'bar' ? 0.24 : 0.08
      context.fillRect((tick.time / length) * width, 0, 1, height)
    }

    if (held) {
      context.globalAlpha = 1
      context.fillStyle = foreground
      context.globalAlpha = 0.06
      context.fillRect(
        (held[0] / length) * width,
        0,
        ((held[1] - held[0]) / length) * width,
        height,
      )
    }

    const edges = (drag && span(drag)) ?? brace()

    if (edges) {
      context.fillStyle = foreground
      context.globalAlpha = 0.55
      context.fillRect((edges[0] / length) * width, 0, 2, height)
      context.fillRect((edges[1] / length) * width - 2, 0, 2, height)
    }

    const count = Math.min(levels.length, Math.floor(width / BAR))
    const played = deck.time() / length
    context.fillStyle = color

    for (let index = 0; index < count; index++) {
      const first = Math.floor((index * levels.length) / count)
      const last = Math.max(first + 1, Math.floor(((index + 1) * levels.length) / count))
      const bar = Math.max(1, Math.max(...levels.slice(first, last)) * (height - 8))
      const heard = index / count < played ? 0.95 : 0.35
      context.globalAlpha = on ? heard : 0.13
      context.fillRect(
        (index * width) / count,
        (height - bar) / 2,
        Math.max(1, width / count - 1.5),
        bar,
      )
    }

    context.globalAlpha = 0.85
    context.fillStyle = foreground
    context.fillRect(Math.max(0, Math.min(width - 1, played * width)), 0, 1, height)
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
    const context = ruler.getContext('2d')
    const width = ruler.clientWidth
    const height = ruler.clientHeight
    const length = deck.length()
    const ratio = Math.min(2, document.defaultView?.devicePixelRatio ?? 1)

    if (context && width > 0) {
      if (
        ruler.width !== Math.round(width * ratio) ||
        ruler.height !== Math.round(height * ratio)
      ) {
        ruler.width = Math.round(width * ratio)
        ruler.height = Math.round(height * ratio)
      }

      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      const style = document.defaultView?.getComputedStyle(ruler)
      context.fillStyle = style?.color ?? 'currentColor'

      if (style) context.font = style.font

      for (const tick of timelineTicks(length, width, rhythm)) {
        const x = (tick.time / length) * width
        const major = tick.kind === 'bar'
        context.globalAlpha = major ? 1 : 0.6
        context.fillRect(x, major ? height / 2 : height - 4, 1, major ? height / 2 : 4)

        if (!tick.label) continue
        const labelWidth = context.measureText(tick.label).width
        context.fillText(
          tick.label,
          Math.max(2, Math.min(x + 4, width - labelWidth - 2)),
          major ? height - 6 : 12,
        )
      }

      const edges = (drag && span(drag)) ?? brace()

      if (edges) {
        const left = (edges[0] / length) * width
        const right = (edges[1] / length) * width
        context.fillStyle = style?.getPropertyValue('--highlight').trim() || context.fillStyle
        context.globalAlpha = 1
        context.fillRect(left, height - 4, right - left, 4)
        context.fillRect(left, height - 14, 5, 14)
        context.fillRect(right - 5, height - 14, 5, 14)
      }
    }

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
    onChange()
  }

  const togglePart = (part: Part) => {
    if (solo !== null) {
      solo = null
      muted.clear()
    } else if (muted.has(part)) muted.delete(part)
    else muted.add(part)

    changed()
  }

  const soloPart = (part: Part) => {
    solo = solo === part ? null : part
    changed()
  }

  const bindWave = (wave: HTMLCanvasElement) => {
    const secondsAt = (event: PointerEvent) => {
      const box = wave.getBoundingClientRect()

      return Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)) * deck.length()
    }

    const gripAt = (event: PointerEvent): LoopGrip | null => {
      const held = brace()

      if (!held) return null

      const box = wave.getBoundingClientRect()
      const x = event.clientX - box.left
      const start = (held[0] / deck.length()) * box.width
      const end = (held[1] / deck.length()) * box.width
      const reach = event.pointerType === 'touch' ? TOUCH_REACH : GRIP_REACH
      const toStart = Math.abs(x - start)
      const toEnd = Math.abs(x - end)

      if (Math.min(toStart, toEnd) <= reach) return toStart < toEnd ? 'start' : 'end'

      return wave === ruler && deck.region() && x > start && x < end ? 'move' : null
    }

    const settle = () => {
      if (adjusting?.moved) deck.settleLoop()

      adjusting = null
      draw()
    }

    wave.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return

      wave.setPointerCapture(event.pointerId)
      const grip = gripAt(event)
      const held = brace()

      if (grip && held) {
        adjusting = {
          grip,
          origin: grip === 'end' ? held[1] : held[0],
          x: event.clientX,
          from: secondsAt(event),
          moved: false,
        }

        return
      }

      drag = { x: event.clientX, from: secondsAt(event), to: null }
    })
    wave.addEventListener('pointermove', (event) => {
      if (adjusting) {
        const slop = adjusting.grip === 'move' ? DRAG_SLOP : 1

        if (!adjusting.moved && Math.abs(event.clientX - adjusting.x) < slop) return

        adjusting = { ...adjusting, moved: true }
        deck.adjust(
          adjusting.grip,
          adjusting.origin + secondsAt(event) - adjusting.from,
          event.metaKey || event.ctrlKey,
        )
        draw()

        return
      }

      if (!drag) {
        const grip = gripAt(event)
        const cursor = grip === 'move' ? 'grab' : 'ew-resize'
        wave.style.cursor = grip ? cursor : ''
      }

      if (!drag || (drag.to === null && Math.abs(event.clientX - drag.x) < DRAG_SLOP)) return

      drag = { ...drag, to: secondsAt(event) }
      draw()
    })
    wave.addEventListener('pointerup', () => {
      if (adjusting) {
        const { grip, moved, from } = adjusting
        settle()

        if (grip === 'move' && !moved) deck.seek(from)

        return
      }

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
      settle()
      drag = null
      draw()
    })
  }

  for (const { part, toggle, only, wave } of PARTS.map((part) => rows[part])) {
    toggle.addEventListener('click', () => togglePart(part))
    only.addEventListener('click', () => soloPart(part))
    bindWave(wave)
  }

  bindWave(previewWave)
  bindWave(ruler)

  return {
    element: element(
      document,
      'div',
      { class: 'canvas-lanes' },
      rulerRow,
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
      drag = null
      adjusting = null
      peaks = levels
      previewMode = preview
      rhythm = timing
      rulerLabel.textContent =
        timing?.status === 'candidate' && (timing.pulseOptions?.length ?? 0) < 2
          ? 'Time / bars'
          : 'Time'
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
    hasStems: () => !previewMode,
    togglePart,
    soloPart,
    audible,
    soloed: (part: Part) => solo === part,
    drumsExcluded: () => !audible('drums'),
    compareDrums: (excluded: boolean) => {
      solo = null
      muted.clear()

      if (excluded) muted.add('drums')
      deck.setAudible(audible)
      sync()
      onChange()
    },
  }
}

export type Lanes = ReturnType<typeof createLanes>
