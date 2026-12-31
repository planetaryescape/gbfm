import type { Camera, Point } from './camera'
import type { PlacedTrack } from './covers'

const HOLD_MS = 350

const SLOP = 6

const FLICK = 45

const FLICK_WINDOW_MS = 80

interface Press {
  readonly track: PlacedTrack | undefined
  readonly origin: Point
  readonly touch: boolean
  timer: ReturnType<typeof setTimeout> | undefined
  far: boolean
  held: boolean
}

interface GestureOptions {
  readonly viewport: HTMLElement
  readonly camera: Camera
  readonly still: boolean
  readonly signal: AbortSignal
  readonly trackAt: (target: EventTarget | null) => PlacedTrack | undefined
  readonly onPressed: (track: PlacedTrack) => void
  readonly onMoving: () => void
  readonly onMoved: (track: PlacedTrack) => void
}

const clampFlick = (value: number) => Math.max(-FLICK, Math.min(FLICK, value))

export const listenForGestures = (options: GestureOptions) => {
  const { viewport, camera, signal } = options
  const pointers = new Map<number, Point>()
  let press: Press | null = null
  let pinch = 0
  let flick: Point = { x: 0, y: 0 }
  let movedAt = 0

  const local = (event: MouseEvent): Point => {
    const box = viewport.getBoundingClientRect()

    return { x: event.clientX - box.left, y: event.clientY - box.top }
  }

  const grab = (held: Press) => {
    if (!held.track) return

    held.held = true
    held.track.element.classList.add('is-held')
  }

  const letGo = () => {
    clearTimeout(press?.timer)
    press?.track?.element.classList.remove('is-held')
    press = null
  }

  const pinchBy = (dx: number, dy: number) => {
    const [first, second] = [...pointers.values()]

    if (!first || !second) return

    const distance = Math.hypot(first.x - second.x, first.y - second.y)

    if (pinch > 0)
      camera.zoomAt({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 }, distance / pinch)

    pinch = distance
    camera.pan(-dx / 2, -dy / 2)
  }

  const beginDrag = (current: Press) => {
    current.far = true
    clearTimeout(current.timer)

    if (current.track && !current.touch) grab(current)

    if (!current.held) viewport.classList.add('is-panning')
  }

  viewport.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button !== 0 || (event.target instanceof Element && event.target.closest('a')))
        return

      viewport.setPointerCapture(event.pointerId)
      pointers.set(event.pointerId, local(event))
      camera.settle()
      flick = { x: 0, y: 0 }

      if (pointers.size > 1) {
        letGo()
        pinch = 0

        return
      }

      const next: Press = {
        track: options.trackAt(event.target),
        origin: local(event),
        touch: event.pointerType === 'touch',
        timer: undefined,
        far: false,
        held: false,
      }

      press = next

      if (next.track && next.touch) next.timer = setTimeout(() => grab(next), HOLD_MS)
    },
    { signal },
  )

  viewport.addEventListener(
    'pointermove',
    (event) => {
      const last = pointers.get(event.pointerId)

      if (!last) return

      const point = local(event)
      const dx = point.x - last.x
      const dy = point.y - last.y
      pointers.set(event.pointerId, point)

      if (pointers.size > 1) {
        pinchBy(dx, dy)

        return
      }

      if (!press) return

      const distance = Math.hypot(point.x - press.origin.x, point.y - press.origin.y)

      if (!press.far && !press.held && distance < SLOP) return

      if (!press.far) beginDrag(press)

      if (press.held && press.track) {
        const { zoom } = camera.view()
        press.track.moveTo(press.track.x() + dx / zoom, press.track.y() + dy / zoom)
        options.onMoving()

        return
      }

      camera.pan(-dx, -dy)
      flick = { x: clampFlick(dx), y: clampFlick(dy) }
      movedAt = event.timeStamp
    },
    { signal },
  )

  const release = (event: PointerEvent) => {
    if (!pointers.delete(event.pointerId)) return

    const finished = press
    pinch = 0
    viewport.classList.remove('is-panning')
    letGo()

    if (!finished) return

    if (finished.held) {
      if (finished.far && finished.track) options.onMoved(finished.track)

      return
    }

    if (event.type === 'pointercancel') return

    if (finished.far) {
      if (!options.still && event.timeStamp - movedAt < FLICK_WINDOW_MS)
        camera.drift(-flick.x * 9, -flick.y * 9)

      return
    }

    if (finished.track) options.onPressed(finished.track)
  }

  viewport.addEventListener('pointerup', release, { signal })
  viewport.addEventListener('pointercancel', release, { signal })
  viewport.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault()
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1

      if (event.ctrlKey || event.metaKey) {
        camera.zoomAt(local(event), Math.exp(-event.deltaY * unit * 0.01))

        return
      }

      camera.settle()
      camera.pan(event.deltaX * unit, event.deltaY * unit)
    },
    { passive: false, signal },
  )
  viewport.addEventListener('scroll', () => viewport.scrollTo(0, 0), { signal })
  signal.addEventListener('abort', letGo, { once: true })
}
