import { Option, Schema } from 'effect'

import { createCamera } from './camera'
import { CanvasPeaks, PARTS, type CanvasDefinition, type CanvasTrack } from './contracts'
import { createCover, type PlacedTrack } from './covers'
import { createCues, skipCue, soloCue, stemCue, switchCue } from './cues'
import { createDeck } from './deck'
import { createDock } from './dock'
import { element } from './dom'
import { listenForGestures } from './gestures'
import { createGlow } from './glow'
import { createLanes } from './lanes'
import { createMapAxis } from './map-axis'
import { createNotePreview } from './note-preview'
import { canvasStorage } from './storage'
import { createStory } from './story'
import { canvasRecordingId } from './track-identity'
import { lastStop } from './trail'
import { createTrail } from './trail-view'

const NOTICE_MS = 4000

const ARROW_STEP = 180

const FAR_ZOOM = 0.4

const SKIPS = new Map([
  ['ArrowLeft', -1],
  ['ArrowRight', 1],
])

const STEM_KEY = /^(?:Digit|Numpad)([1-4])$/

const RESTART_AFTER = 3

const ARROWS = new Map([
  ['ArrowLeft', { x: -ARROW_STEP, y: 0 }],
  ['ArrowRight', { x: ARROW_STEP, y: 0 }],
  ['ArrowUp', { x: 0, y: -ARROW_STEP }],
  ['ArrowDown', { x: 0, y: ARROW_STEP }],
])

interface CanvasOptions {
  readonly canvas: CanvasDefinition
  readonly textHref: string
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
  let drawnZoom = 0
  let noticeTimer: ReturnType<typeof setTimeout> | undefined
  let selectedRecordingIds = new Set(options.selectedRecordingIds)
  let playlistOpen = options.playlistOpen

  host.classList.add('canvas-reading', 'is-map')
  const world = element(document, 'div', { class: 'canvas-world' })

  const viewport = element(
    document,
    'div',
    {
      class: 'canvas-viewport',
      role: 'region',
      'aria-label': 'Boneless collection',
    },
    world,
  )

  const notice = element(document, 'p', { class: 'canvas-notice', role: 'status' })

  const navigation = element(
    document,
    'button',
    {
      type: 'button',
      class: 'canvas-nav-handle',
      'aria-label': 'Show site navigation',
      'aria-expanded': 'false',
      title: 'Site navigation',
    },
    element(document, 'span', { 'aria-hidden': 'true' }),
  )

  const setNavigationOpen = (open: boolean) => {
    navigation.setAttribute('aria-expanded', String(open))
    navigation.setAttribute('aria-label', open ? 'Hide site navigation' : 'Show site navigation')
  }

  navigation.addEventListener(
    'click',
    () => {
      setNavigationOpen(navigation.getAttribute('aria-expanded') !== 'true')
    },
    { signal },
  )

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

  const cues = createCues()

  const deck = createDeck({
    mediaUrl,
    volume: Math.max(0.05, Math.min(1, storage.volume.read())),
    onStarted: () => {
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

  const lanes = createLanes(document, deck, () => sync())
  const dock = createDock(document, lanes.element, lanes.tools, options.textHref)

  const story = createStory(document, canvas, artwork, dock.bar, (id) => {
    const cover = covers.find((candidate) => candidate.track.id === id)

    if (cover) open(cover)
  })

  const leftOffId = lastStop(storage.walks.read(), (id) =>
    covers.some((cover) => cover.track.id === id),
  )

  const firstCover = covers.find((cover) => cover.track.id === leftOffId) ?? covers[0]

  const camera = createCamera(
    viewport,
    {
      x: (firstCover?.x() ?? 4000) - 180,
      y: (firstCover?.y() ?? 3500) + 180,
      zoom: 0.7,
    },
    still,
  )

  const openingView = () => {
    const first = trail.leftOff() ?? covers[0]

    if (!first) return
    camera.aim({ x: first.x() - 180, y: first.y() + 180, zoom: 0.7 })
  }

  const glow = createGlow(document, still)

  const preview = createNotePreview({ document, host, covers, signal })

  const trail = createTrail({
    document,
    covers,
    storage: storage.walks,
    onTravel: (point) => camera.aim(point),
  })

  world.append(glow.element, trail.path, ...covers.map((cover) => cover.element))

  if (canvas.sections.some((section) => section.area === 'drum-energy'))
    world.prepend(createMapAxis(document, canvas.contrast))
  host.replaceChildren(
    viewport,
    preview.element,
    story.element,
    trail.minimap,
    notice,
    dock.element,
    navigation,
  )

  const images = new IntersectionObserver(
    (entries) => {
      const centre = camera.view()

      const distance = ({ target }: IntersectionObserverEntry) => {
        const cover = covers.find((candidate) => candidate.element === target)

        return cover ? Math.hypot(cover.x() - centre.x, cover.y() - centre.y) : 0
      }

      const arriving = entries
        .filter((entry) => entry.isIntersecting)
        .sort((left, right) => distance(left) - distance(right))

      for (const entry of arriving) {
        const cover = covers.find((candidate) => candidate.element === entry.target)
        cover?.loadArtwork()
        images.unobserve(entry.target)
      }
    },
    { root: viewport, rootMargin: '900px' },
  )

  for (const cover of covers) images.observe(cover.element)
  options.onTracks(canvas.tracks)

  const neighbour = (offset: number) => (now ? covers[covers.indexOf(now) + offset] : undefined)

  const measureDock = () =>
    (host.parentElement ?? host).style.setProperty(
      '--canvas-dock',
      `${dock.element.offsetHeight}px`,
    )

  const sync = () => {
    const { controls } = dock
    const started = now !== null
    const loading = deck.loading()
    dock.showPlayback(deck.playing(), loading !== null, deck.muted(), trail.leftOff()?.track.title)
    controls.previous.hidden = !started
    controls.next.hidden = !started
    controls.next.disabled = !neighbour(1)
    const currentRecordingId = now ? canvasRecordingId(now.track) : null
    controls.add.hidden = !started || currentRecordingId === null
    controls.loop.hidden = !started
    controls.compare.hidden = !started || now?.track.source === 'preview'
    controls.compare.setAttribute('aria-pressed', String(lanes.drumsExcluded()))
    controls.closer.hidden = !started
    controls.loop.setAttribute('aria-pressed', String(deck.looping()))
    const saved = currentRecordingId !== null && selectedRecordingIds.has(currentRecordingId)
    controls.add.setAttribute('aria-pressed', String(saved))
    controls.add.title = saved ? 'Remove from saved tracks' : 'Save track'
    controls.playlist.textContent = `Saved tracks · ${selectedRecordingIds.size}`
    controls.playlist.setAttribute('aria-expanded', String(playlistOpen))
    controls.resetLayout.hidden = Object.keys(moved).length === 0
    controls.clearTrail.hidden = !trail.travelled()
    dock.volume.value = String(deck.volume())

    if (loading) dock.showLoading(loading)
    else dock.showTime(deck.time(), deck.length())

    now?.element.classList.toggle('is-loading', loading !== null)
    now?.element.style.setProperty(
      '--canvas-loaded',
      String(loading ? loading.arrived / loading.total : 0),
    )
    lanes.draw()
    measureDock()
  }

  const focusOn = (cover: PlacedTrack) => {
    const { width, height } = camera.size()
    const zoom = Math.min(width < 760 ? 0.55 : 0.8, height / 540)
    camera.aim({
      zoom,
      x: cover.x(),
      y: cover.y() + 60,
    })
  }

  const open = (cover: PlacedTrack) => {
    preview.hide()
    now?.element.classList.remove('is-playing', 'is-loading')
    now = cover
    cover.element.classList.add('is-playing')
    host.classList.add('is-started')
    dock.showTrack(cover.track, artwork(cover.track.id))
    story.showTrack(cover.track)
    trail.visit(cover)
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
    if (!now) {
      const leftOff = trail.leftOff()
      const first = leftOff ?? covers[0]

      if (leftOff) trail.resume()

      if (first) open(first)
    } else if (deck.playing() || deck.pending()) deck.pause()
    else void deck.play()
  }

  const step = (offset: number) => {
    const next = neighbour(offset)

    if (next) {
      open(next)

      return
    }

    if (offset < 0) return

    deck.rewind()
  }

  const back = () => {
    const elapsed = deck.time() - (deck.region()?.[0] ?? 0)

    if (elapsed > RESTART_AFTER || !neighbour(-1)) void deck.restart()
    else step(-1)
  }

  const overview = () => {
    const { width, height } = camera.size()
    const visible = covers.filter((cover) => !cover.element.hidden)

    if (visible.length === 0) return
    const left = Math.min(...visible.map((cover) => cover.x())) - 180
    const right = Math.max(...visible.map((cover) => cover.x())) + 180
    const top = Math.min(...visible.map((cover) => cover.y())) - 180
    const bottom = Math.max(...visible.map((cover) => cover.y())) + 260
    const zoom = Math.min(width / (right - left), height / (bottom - top))
    camera.aim({
      zoom,
      x: (left + right) / 2,
      y: (top + bottom) / 2,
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
  dock.controls.previous.addEventListener('click', back)
  dock.controls.next.addEventListener('click', () => step(1))
  dock.controls.loop.addEventListener('click', () => deck.setLoop(!deck.looping()))
  dock.controls.mute.addEventListener('click', deck.toggleMute)
  dock.controls.overview.addEventListener('click', overview)
  dock.controls.compare.addEventListener('click', () => lanes.compareDrums(!lanes.drumsExcluded()))
  dock.controls.playlist.addEventListener('click', () => {
    options.onPlaylistOpen(!playlistOpen)
  })
  dock.menu.addEventListener('toggle', () => {
    if (dock.menu.open && playlistOpen) options.onPlaylistOpen(false)
  })
  document.addEventListener(
    'pointerdown',
    ({ target }) => {
      if (target instanceof Node && !dock.menu.contains(target)) dock.menu.open = false
    },
    { signal, capture: true },
  )
  dock.controls.add.addEventListener('click', () => {
    if (!now) return
    const recordingId = canvasRecordingId(now.track)

    if (recordingId) options.onToggleTrack(recordingId)
  })
  dock.controls.clearTrail.addEventListener('click', () => {
    trail.clear()
    sync()
  })
  dock.controls.resetLayout.addEventListener('click', () => {
    moved = {}
    storage.layout.write(moved)

    for (const cover of covers) cover.sendHome()

    trail.redraw()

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
    onMoving: trail.redraw,
    onMoved: (cover) => {
      moved = {
        ...moved,
        [cover.track.id]: [Math.round(cover.x()), Math.round(cover.y())],
      }
      storage.layout.write(moved)
      sync()
    },
  })

  host.addEventListener(
    'mousedown',
    (event) => {
      if (!(event.target instanceof Element && event.target.closest('button'))) return

      event.preventDefault()

      if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    },
    { signal },
  )

  document.addEventListener(
    'keydown',
    (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return

      const { target } = event

      if (target instanceof Element && target !== document.body && !host.contains(target)) return

      const typing =
        target instanceof Element &&
        target.closest('input:not([type="range"]), textarea, select, [contenteditable="true"]')

      if (typing) return

      if (document.querySelector(':popover-open, dialog[open]')) return

      if (event.key === ' ') {
        event.preventDefault()
        event.stopPropagation()

        if (event.repeat) return
        cues.play(switchCue(!deck.playing() && !deck.pending()), deck.volume())
        toggle()

        return
      }

      if (target instanceof Element && target.closest('input')) return

      const part = PARTS[Number(STEM_KEY.exec(event.code)?.[1]) - 1]

      if (part) {
        if (!now || !lanes.hasStems() || event.repeat) return

        event.preventDefault()
        dock.setExpanded(true)

        if (event.shiftKey) {
          lanes.soloPart(part)
          cues.play(soloCue(part, lanes.soloed(part)), deck.volume())
        } else {
          lanes.togglePart(part)
          cues.play(stemCue(part, lanes.audible(part)), deck.volume())
        }

        return
      }

      const skip = event.shiftKey ? undefined : SKIPS.get(event.key)

      if (skip) {
        event.preventDefault()

        if (event.repeat || !neighbour(skip)) return
        cues.play(skipCue(skip), deck.volume())
        step(skip)

        return
      }

      const arrow = ARROWS.get(event.key)

      if (arrow) {
        event.preventDefault()
        camera.drift(arrow.x, arrow.y)
      } else if (event.key.toLowerCase() === 'r' && now && !event.repeat) {
        deck.setLoop(!deck.looping())
        cues.play(switchCue(deck.looping()), deck.volume())
      } else if (event.key.toLowerCase() === 'z' && now) {
        dock.setExpanded(true)
        lanes.zoomToLoop()
      } else if (event.key.toLowerCase() === 'x' && now) lanes.zoomToAll()
      else if (event.key === 'm' && now) {
        const before = deck.volume()
        deck.toggleMute()
        cues.play(switchCue(!deck.muted()), before || deck.volume())
      } else if (event.key === '+' || event.key === '=') camera.zoomBy(1.25)
      else if (event.key === '-') camera.zoomBy(0.8)
      else if (event.key === 'Escape') {
        preview.hide()
        setNavigationOpen(false)
        options.onPlaylistOpen(false)
      }
    },
    { signal, capture: true },
  )

  const tick = () => {
    const view = camera.advance()
    const { zoom } = view
    const origin = camera.project({ x: 0, y: 0 })
    world.style.transform = `translate(${origin.x}px, ${origin.y}px) scale(${zoom})`
    world.classList.toggle('is-far', zoom < FAR_ZOOM)

    if (Math.abs(zoom - drawnZoom) > 0.001) {
      drawnZoom = zoom
      world.style.setProperty('--canvas-unscale', String(1 / zoom))
    }

    glow.follow(now, deck.playing() ? deck.bass() : 0)

    trail.follow(view, camera.size())
    preview.place(zoom < FAR_ZOOM)

    if (deck.playing()) {
      dock.showTime(deck.time(), deck.length())
      lanes.draw()
    }

    frame = window.requestAnimationFrame(tick)
  }

  const themed = new MutationObserver(() => lanes.draw())
  themed.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['class', 'data-theme'],
  })

  const resized = new ResizeObserver(() => {
    sync()

    if (!now) openingView()
  })

  resized.observe(host)
  resized.observe(dock.element)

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
      themed.disconnect()
      images.disconnect()
      cues.dispose()
      deck.dispose()
      host.classList.remove('canvas-reading', 'is-map', 'is-started')
      host.replaceChildren()
    },
  }
}
