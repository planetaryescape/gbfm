export interface Point {
  readonly x: number
  readonly y: number
}

export interface View extends Point {
  readonly zoom: number
}

const LIMITS = { left: -500, right: 7500, top: -500, bottom: 2000, near: 2.4, far: 0.04 }

const EASE = 0.13

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

const within = (view: View): View => ({
  x: clamp(view.x, LIMITS.left, LIMITS.right),
  y: clamp(view.y, LIMITS.top, LIMITS.bottom),
  zoom: clamp(view.zoom, LIMITS.far, LIMITS.near),
})

export const createCamera = (viewport: HTMLElement, initial: View, still: boolean) => {
  let view = initial
  let aim = initial

  const size = () => ({ width: viewport.clientWidth, height: viewport.clientHeight })

  return {
    size,
    view: () => view,
    aim: (next: Partial<View>) => {
      aim = within({ ...aim, ...next })
    },
    settle: () => {
      aim = view
    },
    drift: (dx: number, dy: number) => {
      aim = within({ ...aim, x: aim.x + dx / view.zoom, y: aim.y + dy / view.zoom })
    },
    pan: (dx: number, dy: number) => {
      aim = within({ ...aim, x: aim.x + dx / view.zoom, y: aim.y + dy / view.zoom })
      view = { ...aim, zoom: view.zoom }
    },
    zoomBy: (factor: number) => {
      aim = within({ ...aim, zoom: aim.zoom * factor })
    },
    zoomAt: (point: Point, factor: number) => {
      const { width, height } = size()
      const offsetX = point.x - width / 2
      const offsetY = point.y - height / 2
      const zoom = clamp(view.zoom * factor, LIMITS.far, LIMITS.near)
      aim = within({
        x: offsetX / view.zoom + view.x - offsetX / zoom,
        y: offsetY / view.zoom + view.y - offsetY / zoom,
        zoom,
      })
      view = aim
    },
    advance: () => {
      const ease = still ? 1 : EASE
      view = {
        x: view.x + (aim.x - view.x) * ease,
        y: view.y + (aim.y - view.y) * ease,
        zoom: view.zoom + (aim.zoom - view.zoom) * ease,
      }

      return view
    },
    project: ({ x, y }: Point): Point => {
      const { width, height } = size()

      return {
        x: (x - view.x) * view.zoom + width / 2,
        y: (y - view.y) * view.zoom + height / 2,
      }
    },
  }
}

export type Camera = ReturnType<typeof createCamera>
