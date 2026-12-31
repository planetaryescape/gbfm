import { byPart, PART_NAMES, PARTS, type ByPart, type Part } from './contracts'
import type { Deck } from './deck'
import { element } from './dom'
import type { LoopGrip, LoopRegion } from './loop'
import type { CanvasRhythm } from './rhythm'
import { timelineTicks } from './timeline'
import {
  frameLoop,
  loudest,
  loudness,
  panView,
  revealTime,
  zoomView,
  type WaveView,
} from './wave-view'

const DRAG_SLOP = 6

const GRIP_REACH = 10

const TOUCH_REACH = 16

const SNAP_REACH = 4

const SELECT_REACH = 8

const FINE = 0.1

const ZOOM_STEP = 2

const BAR = 3

interface Adjustment {
  readonly grip: LoopGrip
  readonly at: number
  readonly pressedAt: number
  readonly pressedX: number
  readonly x: number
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
  let view: WaveView | null = null
  let following = false
  let ceiling: number | null = null
  let detailStep = 0
  const detail = byPart(() => new Map<number, number>())
  let rhythm: CanvasRhythm | undefined

  const audible = (part: Part) => (solo === null ? !muted.has(part) : solo === part)

  const visible = (): WaveView => view ?? { start: 0, size: deck.length() }

  const tool = (label: string, text: string, title = label) =>
    element(
      document,
      'button',
      { type: 'button', class: 'btn btn-quiet canvas-zoom', 'aria-label': label, title },
      text,
    )

  const zoomOut = tool('Zoom out', '−')
  const zoomIn = tool('Zoom in', '+')
  const zoomLoop = tool('Zoom to loop', 'Zoom to loop', 'Zoom to loop (Z)')
  const zoomAll = tool('Show all', 'Show all', 'Show the whole clip (X)')
  zoomLoop.setAttribute('aria-keyshortcuts', 'Z')
  zoomAll.setAttribute('aria-keyshortcuts', 'X')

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

  const detailLevel = (part: Part, index: number, step: number) => {
    const buffer = deck.buffer(part)

    if (!buffer) return null

    if (ceiling === null)
      ceiling = loudest(
        PARTS.flatMap((each) => {
          const other = deck.buffer(each)

          return other ? [other] : []
        }),
      )

    if (detailStep !== step) {
      for (const each of PARTS) detail[each].clear()

      detailStep = step
    }

    const held = detail[part].get(index)

    if (held !== undefined) return held

    const level = loudness(
      buffer.getChannelData(0),
      buffer.sampleRate,
      index * step,
      (index + 1) * step,
    )

    const share = ceiling > 0 ? Math.min(1, level / ceiling) : 0
    detail[part].set(index, share)

    return share
  }

  const paintWave = (
    part: Part,
    wave: HTMLCanvasElement,
    levels: ReadonlyArray<number>,
    on: boolean,
  ) => {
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
    const shown = visible()
    const place = (time: number) => ((time - shown.start) / shown.size) * width
    const held = (drag && span(drag)) ?? deck.region()

    for (const tick of timelineTicks(length, (width * length) / shown.size, rhythm)) {
      if (tick.kind === 'second' && rhythm?.bpm) continue
      context.fillStyle = foreground
      context.globalAlpha = tick.kind === 'bar' ? 0.24 : 0.08
      context.fillRect(place(tick.time), 0, 1, height)
    }

    if (held) {
      context.globalAlpha = 1
      context.fillStyle = foreground
      context.globalAlpha = 0.06
      context.fillRect(place(held[0]), 0, place(held[1]) - place(held[0]), height)
    }

    const edges = (drag && span(drag)) ?? brace()

    if (edges) {
      context.fillStyle = foreground
      context.globalAlpha = 0.55
      context.fillRect(place(edges[0]), 0, 2, height)
      context.fillRect(place(edges[1]) - 2, 0, 2, height)
    }

    const bars = view ? Math.floor(width / BAR) : Math.min(levels.length, Math.floor(width / BAR))
    const step = shown.size / bars
    const played = deck.time()
    context.fillStyle = color

    const lastBar = bars > 0 ? Math.ceil((shown.start + shown.size) / step) : 0

    for (let index = Math.floor(shown.start / step); index < lastBar; index++) {
      const from = index * step
      const first = Math.floor((from / length) * levels.length + 1e-6)
      const last = Math.max(first + 1, Math.floor(((from + step) / length) * levels.length))
      const coarse = Math.max(0, ...levels.slice(first, last))
      const level = view ? (detailLevel(part, index, step) ?? coarse) : coarse
      const bar = Math.max(1, level * (height - 8))
      const heard = from < played ? 0.95 : 0.35
      context.globalAlpha = on ? heard : 0.13
      context.fillRect(place(from), (height - bar) / 2, Math.max(1, width / bars - 1.5), bar)
    }

    const needle = place(played)

    if (needle < 0 || needle > width) return

    context.globalAlpha = 0.85
    context.fillStyle = foreground
    context.fillRect(Math.min(width - 1, needle), 0, 1, height)
  }

  const paint = (part: Part) => {
    const levels = peaks?.[part] ?? []

    paintWave(part, rows[part].wave, levels, audible(part))
  }

  const paintPreview = () => {
    const levels = peaks?.other ?? []

    paintWave('other', previewWave, levels, true)
  }

  const follow = () => {
    if (!view) return

    const at = deck.time()
    const seen = at >= view.start && at <= view.start + view.size

    if (!seen && following && deck.playing() && !drag && !adjusting)
      view = panView(view, at - view.start, deck.length())

    following = seen || following
  }

  const draw = () => {
    follow()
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

      const shown = visible()
      const place = (time: number) => ((time - shown.start) / shown.size) * width

      if (view) {
        context.globalAlpha = 0.2
        context.fillRect(0, 0, width, 2)
        context.globalAlpha = 1
        context.fillRect((view.start / length) * width, 0, (view.size / length) * width, 2)
      }

      for (const tick of timelineTicks(length, (width * length) / shown.size, rhythm)) {
        const x = place(tick.time)

        if (x < -1 || x > width + 1) continue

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
        const left = place(edges[0])
        const right = place(edges[1])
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

  const setView = (next: WaveView | null) => {
    view = next
    following = false
    zoomOut.disabled = next === null
    zoomAll.disabled = next === null
    draw()
  }

  const zoomBy = (factor: number) => {
    const shown = visible()
    const middle = shown.start + shown.size / 2
    const at = deck.time()
    const anchor = at >= shown.start && at <= shown.start + shown.size ? at : middle
    setView(zoomView(shown, factor, anchor, deck.length()))
  }

  const zoomToLoop = () => {
    const region = deck.region()

    if (region) setView(frameLoop(region, deck.length()))
    else zoomBy(ZOOM_STEP * 2)
  }

  zoomOut.addEventListener('click', () => zoomBy(1 / ZOOM_STEP))
  zoomIn.addEventListener('click', () => zoomBy(ZOOM_STEP))
  zoomLoop.addEventListener('click', zoomToLoop)
  zoomAll.addEventListener('click', () => setView(null))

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
    const secondsAt = (event: MouseEvent) => {
      const box = wave.getBoundingClientRect()

      const shown = visible()
      const across = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))

      return shown.start + across * shown.size
    }

    const secondsPerPixel = () => visible().size / Math.max(1, wave.clientWidth)

    const snapReach = (event: PointerEvent, pixels: number) =>
      event.metaKey || event.ctrlKey ? 0 : pixels * secondsPerPixel()

    const gripAt = (event: PointerEvent): LoopGrip | null => {
      const held = brace()

      if (!held) return null

      const box = wave.getBoundingClientRect()
      const x = event.clientX - box.left
      const shown = visible()
      const start = ((held[0] - shown.start) / shown.size) * box.width
      const end = ((held[1] - shown.start) / shown.size) * box.width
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
          at: grip === 'end' ? held[1] : held[0],
          pressedAt: secondsAt(event),
          pressedX: event.clientX,
          x: event.clientX,
          moved: false,
        }

        return
      }

      drag = { x: event.clientX, from: secondsAt(event), to: null }
    })
    wave.addEventListener('pointermove', (event) => {
      if (adjusting) {
        const slop = adjusting.grip === 'move' ? DRAG_SLOP : 1

        if (!adjusting.moved && Math.abs(event.clientX - adjusting.pressedX) < slop) return

        const speed = event.shiftKey ? FINE : 1
        const at = adjusting.at + (event.clientX - adjusting.x) * secondsPerPixel() * speed
        adjusting = { ...adjusting, at, x: event.clientX, moved: true }
        deck.adjust(adjusting.grip, at, snapReach(event, SNAP_REACH))

        if (view && adjusting.grip !== 'move') view = revealTime(view, at, deck.length())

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
    wave.addEventListener('pointerup', (event) => {
      if (adjusting) {
        const { grip, moved, pressedAt } = adjusting
        settle()

        if (grip === 'move' && !moved) deck.seek(pressedAt)

        return
      }

      const finished = drag
      drag = null

      if (!finished) return

      if (finished.to !== null) {
        deck.loopBetween(finished.from, finished.to, snapReach(event, SELECT_REACH))
        draw()

        return
      }

      const region = deck.region()

      if (region && (finished.from < region[0] || finished.from > region[1]))
        deck.setLoop(true, null)

      deck.seek(finished.from)
    })
    wave.addEventListener(
      'wheel',
      (event) => {
        const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1

        if (event.ctrlKey || event.metaKey) {
          event.preventDefault()
          setView(
            zoomView(
              visible(),
              Math.exp(-event.deltaY * unit * 0.01),
              secondsAt(event),
              deck.length(),
            ),
          )
        } else if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
          event.preventDefault()

          if (view) setView(panView(view, event.deltaX * unit * secondsPerPixel(), deck.length()))
        }
      },
      { passive: false },
    )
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

  setView(null)

  return {
    tools: element(
      document,
      'div',
      { class: 'canvas-zoom-tools', role: 'group', 'aria-label': 'Waveform zoom' },
      zoomLoop,
      zoomAll,
      zoomOut,
      zoomIn,
    ),
    zoomToLoop,
    zoomToAll: () => setView(null),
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
      ceiling = null
      detailStep = 0
      setView(null)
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
