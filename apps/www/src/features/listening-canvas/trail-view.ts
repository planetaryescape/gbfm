import type { Point, View } from './camera'
import type { PlacedTrack } from './covers'
import { recordVisit, trailLegs, visitNumbers, type TrailLeg } from './trail'

const SVG = 'http://www.w3.org/2000/svg'

const MINIMAP = { width: 200, height: 130, inset: 12 }

const OLDEST_LEG = 0.35

interface Size {
  readonly width: number
  readonly height: number
}

interface TrailOptions {
  readonly document: Document
  readonly covers: ReadonlyArray<PlacedTrack>
  readonly onTravel: (point: Point) => void
}

export const createTrail = ({ document, covers, onTravel }: TrailOptions) => {
  const svg = <K extends keyof SVGElementTagNameMap>(
    tag: K,
    attributes: Readonly<Record<string, string | number>> = {},
    ...children: ReadonlyArray<Node>
  ) => {
    const node = document.createElementNS(SVG, tag)

    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value))
    node.append(...children)

    return node
  }

  const path = svg('svg', { class: 'canvas-trail', 'aria-hidden': 'true' })
  const drawing = svg('g')
  const window = svg('rect', { class: 'canvas-minimap-window' })

  const minimap = svg(
    'svg',
    {
      class: 'canvas-minimap',
      role: 'img',
      width: MINIMAP.width,
      height: MINIMAP.height,
      viewBox: `0 0 ${MINIMAP.width} ${MINIMAP.height}`,
    },
    window,
    drawing,
  )

  const byId = new Map(covers.map((cover) => [cover.track.id, cover]))
  let visits: ReadonlyArray<string> = []
  let origin: Point = { x: 0, y: 0 }
  let scale = 1

  const toMinimap = ({ x, y }: Point): Point => ({
    x: (x - origin.x) * scale + MINIMAP.width / 2,
    y: (y - origin.y) * scale + MINIMAP.height / 2,
  })

  const fit = () => {
    const xs = covers.map((cover) => cover.x())
    const ys = covers.map((cover) => cover.y())
    const left = Math.min(...xs)
    const right = Math.max(...xs)
    const top = Math.min(...ys)
    const bottom = Math.max(...ys)
    origin = { x: (left + right) / 2, y: (top + bottom) / 2 }
    scale = Math.min(
      (MINIMAP.width - MINIMAP.inset * 2) / Math.max(1, right - left),
      (MINIMAP.height - MINIMAP.inset * 2) / Math.max(1, bottom - top),
    )
  }

  const drawLegs = (legs: ReadonlyArray<TrailLeg>, fresh: boolean) =>
    legs.map((leg, index) => {
      const latest = index === legs.length - 1
      const age = legs.length < 2 ? 1 : index / (legs.length - 1)

      return svg(
        'g',
        {
          class: latest && fresh ? 'canvas-trail-leg is-new' : 'canvas-trail-leg',
          opacity: OLDEST_LEG + (1 - OLDEST_LEG) * age,
        },
        svg('path', { class: 'canvas-trail-line', d: leg.path, pathLength: 1 }),
        ...leg.arrows.map(({ x, y, angle }) =>
          svg(
            'g',
            { transform: `translate(${x} ${y}) rotate(${angle})` },
            svg('path', { class: 'canvas-trail-arrow', d: 'M-4 -6L4 0L-4 6' }),
          ),
        ),
      )
    })

  const draw = (fresh: boolean) => {
    const stops = visits.flatMap((id) => {
      const cover = byId.get(id)

      return cover ? [{ x: cover.x(), y: cover.y() }] : []
    })

    fit()
    path.replaceChildren(...drawLegs(trailLegs(stops, { bend: 160, spacing: 250 }), fresh))

    const numbers = visitNumbers(visits)
    const current = visits.at(-1)

    const dots = covers.map((cover) => {
      const { id } = cover.track
      const point = toMinimap({ x: cover.x(), y: cover.y() })
      const visited = numbers.has(id)

      const state = id === current ? 'is-current' : visited ? 'is-visited' : ''

      return svg('circle', {
        class: `canvas-minimap-dot ${state}`,
        cx: point.x,
        cy: point.y,
        r: id === current ? 4.5 : visited ? 3 : 1.5,
      })
    })

    drawing.replaceChildren(
      ...drawLegs(trailLegs(stops.map(toMinimap), { bend: 14, spacing: 90 }), false),
      ...dots,
    )

    for (const cover of covers) cover.showVisits(numbers.get(cover.track.id) ?? [])

    minimap.classList.toggle('is-shown', visits.length > 0)
    minimap.setAttribute(
      'aria-label',
      `Your trail: ${visits.length} ${visits.length === 1 ? 'stop' : 'stops'}`,
    )
  }

  minimap.addEventListener('click', (event) => {
    const box = minimap.getBoundingClientRect()
    const x = ((event.clientX - box.left) / box.width) * MINIMAP.width
    const y = ((event.clientY - box.top) / box.height) * MINIMAP.height
    onTravel({
      x: (x - MINIMAP.width / 2) / scale + origin.x,
      y: (y - MINIMAP.height / 2) / scale + origin.y,
    })
  })

  draw(false)

  return {
    path,
    minimap,
    visit: (cover: PlacedTrack) => {
      const next = recordVisit(visits, cover.track.id)

      if (next === visits) return
      visits = next
      draw(true)
    },
    redraw: () => draw(false),
    follow: (view: View, size: Size) => {
      const corner = toMinimap({
        x: view.x - size.width / 2 / view.zoom,
        y: view.y - size.height / 2 / view.zoom,
      })

      window.setAttribute('x', String(corner.x))
      window.setAttribute('y', String(corner.y))
      window.setAttribute('width', String((size.width / view.zoom) * scale))
      window.setAttribute('height', String((size.height / view.zoom) * scale))
    },
  }
}
