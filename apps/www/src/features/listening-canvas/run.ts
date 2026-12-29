import { Option, Schema } from 'effect'

import { createAreaNavigation } from './areas'
import { createCamera, introView } from './camera'
import { CanvasPeaks, type CanvasDefinition, type CanvasTrack } from './contracts'
import { createCover, createPassages, type PlacedTrack } from './covers'
import { createDeck } from './deck'
import { createDock } from './dock'
import { element } from './dom'
import { listenForGestures } from './gestures'
import { createLanes } from './lanes'
import { canvasStorage } from './storage'
import { canvasRecordingId } from './track-identity'

const NOTICE_MS = 4000

const ARROW_STEP = 180

const FAR_ZOOM = 0.4

const ARROWS = new Map([
  ['ArrowLeft', { x: -ARROW_STEP, y: 0 }],
  ['ArrowRight', { x: ARROW_STEP, y: 0 }],
  ['ArrowUp', { x: 0, y: -ARROW_STEP }],
  ['ArrowDown', { x: 0, y: ARROW_STEP }],
])

interface CanvasOptions {
  readonly canvas: CanvasDefinition
  readonly mediaUrl: (path: string) => string
  readonly selectedRecordingIds: ReadonlyArray<string>
  readonly playlistOpen: boolean
  readonly onStarted: () => void
  readonly onTracks: (tracks: ReadonlyArray<CanvasTrack>) => void
  readonly onToggleTrack: (recordingId: string) => void
  readonly onPlaylistOpen: (open: boolean) => void
}

export const runCanvas = (host: HTMLElement, options: CanvasOptions) => {
  const { canvas, mediaUrl } = options
  const document = host.ownerDocument
  const window = document.defaultView ?? globalThis.window
  const life = new AbortController()
  const { signal } = life
  const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const storage = canvasStorage(canvas.name)
  const artwork = (id: string) => mediaUrl(`art/${id}.jpg`)
  let moved = storage.layout.read()
  let now: PlacedTrack | null = null
  let peaks: CanvasPeaks = {}
  let frame = 0
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  const heard = new Set<string>()
  let selectedRecordingIds = new Set(options.selectedRecordingIds)
  let playlistOpen = options.playlistOpen

  const route = element(document, 'canvas', { class: 'canvas-route', 'aria-hidden': 'true' })
  const world = element(document, 'div', { class: 'canvas-world' })

  const viewport = element(
    document,
    'div',
    {
      class: 'canvas-viewport',
      role: 'region',
      'aria-label': 'Listening canvas. Drag to move, scroll or pinch to zoom.',
    },
    world,
  )

  const notice = element(document, 'p', { class: 'canvas-notice', role: 'status' })

  const say = (text: string) => {
    notice.textContent = text
    notice.classList.add('is-shown')
    clearTimeout(noticeTimer)
    noticeTimer = setTimeout(() => notice.classList.remove('is-shown'), NOTICE_MS)
  }

  const covers = canvas.tracks.map((track) => {
    const cover = createCover(document, track, artwork(track.id))
    const place = moved[track.id]

    if (place) cover.moveTo(place[0], place[1])

    return cover
  })

  const connections = covers.flatMap((cover, index) => {
    const previous = cover.track.area
      ? covers
          .filter((candidate) => candidate !== cover && candidate.track.area === cover.track.area)
          .sort(
            (a, b) =>
              Math.hypot(a.x() - cover.x(), a.y() - cover.y()) -
              Math.hypot(b.x() - cover.x(), b.y() - cover.y()),
          )[0]
      : covers[index - 1]

    return previous ? [{ from: previous, to: cover }] : []
  })

  const deck = createDeck({
    mediaUrl,
    volume: Math.max(0.05, Math.min(1, storage.volume.read())),
    onStarted: () => {
      if (now) heard.add(now.track.id)

      const next = neighbour(1)

      if (next) deck.preload(next.track.id, next.track.source ?? 'stems')

      options.onStarted()
    },
    onChange: () => sync(),
    onEnded: () => step(1),
    onFailed: () => {
      if (now) say(`Couldn't load ${now.track.title}`)

      sync()
    },
  })

  const lanes = createLanes(document, deck)
  const dock = createDock(document, lanes.element)
  const passages = createPassages(document, canvas, artwork)

  world.append(...passages, ...covers.map((cover) => cover.element))
  host.replaceChildren(route, viewport, notice, dock.element)
  options.onTracks(canvas.tracks)

  const intro = passages[0]

  const frameIntro = () => {
    if (intro) intro.style.width = host.clientWidth < 760 ? '620px' : '900px'

    return introView(
      { width: host.clientWidth, height: host.clientHeight },
      { width: intro?.offsetWidth ?? 900, height: intro?.offsetHeight ?? 900 },
      dock.element.offsetHeight,
    )
  }

  const camera = createCamera(viewport, frameIntro(), still)

  const areas = createAreaNavigation(
    document,
    canvas,
    covers,
    camera,
    dock.element,
    () => camera.aim(frameIntro()),
    signal,
  )

  host.append(areas)

  const neighbour = (offset: number) => (now ? covers[covers.indexOf(now) + offset] : undefined)

  const measureDock = () =>
    (host.parentElement ?? host).style.setProperty(
      '--canvas-dock',
      `${dock.element.offsetHeight}px`,
    )

  const sync = () => {
    const { controls } = dock
    const started = now !== null
    const running = deck.playing() ? 'Pause' : 'Play'
    controls.play.textContent = started ? running : 'Play'
    controls.previous.hidden = !neighbour(-1)
    controls.next.hidden = !neighbour(1)
    const currentRecordingId = now ? canvasRecordingId(now.track) : null
    controls.add.hidden = !started || currentRecordingId === null
    controls.restart.hidden = !started
    controls.loop.hidden = !started
    dock.sound.hidden = !started
    controls.loop.setAttribute('aria-pressed', String(deck.looping()))
    controls.add.textContent =
      currentRecordingId && selectedRecordingIds.has(currentRecordingId)
        ? 'Added'
        : 'Add to playlist'
    controls.playlist.textContent = `Your playlist (${selectedRecordingIds.size})`
    controls.playlist.setAttribute('aria-expanded', String(playlistOpen))
    controls.resetLayout.hidden = Object.keys(moved).length === 0
    controls.mute.textContent = deck.muted() ? 'Unmute' : 'Mute'
    dock.volume.value = String(deck.volume())
    dock.showTime(deck.time(), deck.length())
    lanes.draw()
    measureDock()
  }

  const tint = ([red, green, blue]: readonly [number, number, number]) => {
    const scale = Math.min(1, 95 / Math.max(red, green, blue, 1))

    host.style.backgroundColor = `rgb(${Math.round(red * scale)}, ${Math.round(green * scale)}, ${Math.round(blue * scale)})`
  }

  const focusOn = (cover: PlacedTrack) => {
    const { width, height } = camera.size()
    const room = height - dock.element.offsetHeight
    const upper = cover.y() < 640
    const zoom = Math.min(width < 760 ? 0.55 : 0.8, upper ? room / 830 : 1)
    camera.aim({
      zoom,
      x: cover.x(),
      y: (upper ? cover.y() - 165 : cover.y()) + dock.element.offsetHeight / 2 / zoom,
    })
  }

  const open = (cover: PlacedTrack) => {
    now?.element.classList.remove('is-playing')
    now = cover
    cover.element.classList.add('is-playing')
    host.classList.add('is-started')
    tint(cover.track.rgb)
    dock.showTrack(cover.track)
    void deck.open(cover.track.id, cover.track.source ?? 'stems', {
      loop: cover.track.loop,
      beats: cover.track.rhythm?.bpm ? cover.track.rhythm.beats : [],
    })
    lanes.show(
      cover.track.share,
      peaks[cover.track.id] ?? null,
      cover.track.source === 'preview',
      cover.track.rhythm,
    )
    sync()
    focusOn(cover)
  }

  const toggle = () => {
    const [first] = covers

    if (!now) {
      if (first) open(first)
    } else if (deck.playing()) deck.pause()
    else void deck.play()
  }

  const step = (offset: number) => {
    const next = neighbour(offset)

    if (next) {
      open(next)

      return
    }

    if (offset < 0) return

    const ending = canvas.sections.at(-1)
    deck.rewind()

    if (ending)
      camera.aim({
        x: ending.x + (ending.width ?? 800) / 2,
        y: 480,
        zoom: Math.min(0.8, camera.size().width / 900),
      })
  }

  const overview = () => {
    const { width, height } = camera.size()
    const left = Math.min(...covers.map((cover) => cover.x()), 0) - 500
    const right = Math.max(...covers.map((cover) => cover.x()), 6300) + 500
    const top = Math.min(-300, ...canvas.sections.map((section) => section.y ?? 0))

    const bottom =
      Math.max(
        ...covers.map((cover) => cover.y()),
        ...canvas.sections.map((section) => (section.y ?? 0) + 600),
        1400,
      ) + 500

    const zoom = Math.min(
      width / (right - left),
      (height - dock.element.offsetHeight) / (bottom - top),
    )

    camera.aim({
      zoom,
      x: (left + right) / 2,
      y: (top + bottom) / 2 + dock.element.offsetHeight / 2 / zoom,
    })
  }

  const press = (cover: PlacedTrack) => (cover === now ? toggle() : open(cover))

  for (const cover of covers) {
    cover.button.addEventListener('focus', () => {
      if (cover.button.matches(':focus-visible')) camera.aim({ x: cover.x(), y: cover.y() })
    })
    cover.button.addEventListener('click', (event) => {
      if (event.detail === 0) press(cover)
    })
  }

  dock.controls.play.addEventListener('click', toggle)
  dock.controls.previous.addEventListener('click', () => step(-1))
  dock.controls.next.addEventListener('click', () => step(1))
  dock.controls.restart.addEventListener('click', () => void deck.restart())
  dock.controls.loop.addEventListener('click', () => deck.setLoop(!deck.looping()))
  dock.controls.mute.addEventListener('click', deck.toggleMute)
  dock.controls.overview.addEventListener('click', overview)
  dock.controls.playlist.addEventListener('click', () => options.onPlaylistOpen(!playlistOpen))
  dock.controls.add.addEventListener('click', () => {
    if (!now) return
    const recordingId = canvasRecordingId(now.track)

    if (recordingId) options.onToggleTrack(recordingId)
  })
  dock.controls.resetLayout.addEventListener('click', () => {
    moved = {}
    storage.layout.write(moved)

    for (const cover of covers) cover.sendHome()

    sync()
  })
  dock.volume.addEventListener('input', () => {
    const volume = Number(dock.volume.value)
    deck.setVolume(volume)

    if (volume > 0) storage.volume.write(volume)
  })

  listenForGestures({
    viewport,
    camera,
    still,
    signal,
    trackAt: (target) =>
      covers.find((cover) => target instanceof Node && cover.button.contains(target)),
    onPressed: press,
    onMoved: (cover) => {
      moved = {
        ...moved,
        [cover.track.id]: [Math.round(cover.x()), Math.round(cover.y())],
      }
      storage.layout.write(moved)
      sync()
    },
  })

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return

      const { target } = event

      if (target instanceof Element && target !== document.body && !host.contains(target)) return

      if (target === dock.volume || document.querySelector(':popover-open, dialog[open]')) return

      const arrow = ARROWS.get(event.key)

      if (arrow) {
        event.preventDefault()
        camera.drift(arrow.x, arrow.y)
      } else if (event.key === ' ' && !(target instanceof Element && target.closest('button, a'))) {
        event.preventDefault()
        event.stopPropagation()
        toggle()
      } else if (event.key === 'l' && now) deck.setLoop(!deck.looping())
      else if (event.key === 'm' && now) deck.toggleMute()
      else if (event.key === '+' || event.key === '=') camera.zoomBy(1.25)
      else if (event.key === '-') camera.zoomBy(0.8)
      else if (event.key === 'Escape') options.onPlaylistOpen(false)
    },
    { signal, capture: true },
  )

  const drawRoute = (zoom: number) => {
    const context = route.getContext('2d')

    if (!context) return

    const ratio = Math.min(2, window.devicePixelRatio)
    const { width, height } = camera.size()

    if (route.width !== Math.round(width * ratio) || route.height !== Math.round(height * ratio)) {
      route.width = Math.round(width * ratio)
      route.height = Math.round(height * ratio)
    }

    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    context.strokeStyle = now ? '#ffffff' : '#1b2436'
    context.lineWidth = Math.max(1.5, 4 * zoom)

    for (const { from: previous, to: cover } of connections) {
      const from = camera.project({ x: previous.x(), y: previous.y() })
      const to = camera.project({ x: cover.x(), y: cover.y() })
      const walked = heard.has(previous.track.id) && heard.has(cover.track.id)
      context.globalAlpha = walked ? 0.45 : 0.12
      context.beginPath()
      context.moveTo(from.x, from.y)
      context.bezierCurveTo(from.x, (from.y + to.y) / 2, to.x, (from.y + to.y) / 2, to.x, to.y)
      context.stroke()
    }
  }

  const tick = () => {
    const { zoom } = camera.advance()
    const origin = camera.project({ x: 0, y: 0 })
    world.style.transform = `translate(${origin.x}px, ${origin.y}px) scale(${zoom})`
    world.classList.toggle('is-far', zoom < FAR_ZOOM)
    drawRoute(zoom)
    now?.button.style.setProperty('--beat', String(still ? 1 : 1.02 + deck.bass() * 0.06))

    if (deck.playing()) {
      dock.showTime(deck.time(), deck.length())
      lanes.draw()
    }

    frame = window.requestAnimationFrame(tick)
  }

  const resized = new ResizeObserver(() => {
    sync()

    if (!now) camera.aim(frameIntro())
  })

  resized.observe(host)
  resized.observe(dock.element)

  if (intro) resized.observe(intro)

  fetch(mediaUrl('peaks.json'), { signal })
    .then((response) => (response.ok ? response.json() : null))
    .then((body) => {
      peaks = Option.getOrElse(Schema.decodeUnknownOption(CanvasPeaks)(body), () => ({}))

      if (now) lanes.setPeaks(peaks[now.track.id] ?? null)
    })
    .catch(() => undefined)

  sync()
  tick()

  return {
    pause: () => {
      deck.pause()
    },
    update: (next: {
      readonly selectedRecordingIds: ReadonlyArray<string>
      readonly playlistOpen: boolean
    }) => {
      selectedRecordingIds = new Set(next.selectedRecordingIds)
      playlistOpen = next.playlistOpen
      sync()
    },
    dispose: () => {
      life.abort()
      window.cancelAnimationFrame(frame)
      clearTimeout(noticeTimer)
      resized.disconnect()
      deck.dispose()
      host.replaceChildren()
    },
  }
}
