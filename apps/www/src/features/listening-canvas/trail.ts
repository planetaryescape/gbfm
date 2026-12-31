import type { Point } from './camera'

export interface TrailArrow extends Point {
  readonly angle: number
}

export interface TrailLeg {
  readonly path: string
  readonly arrows: ReadonlyArray<TrailArrow>
}

export interface TrailCurve {
  readonly bend: number
  readonly spacing: number
}

export interface Walk {
  readonly startedAt: number
  readonly stops: ReadonlyArray<string>
}

const REMEMBERED_WALKS = 20

export const rememberWalk = (walks: ReadonlyArray<Walk>, walk: Walk): ReadonlyArray<Walk> =>
  [...walks.filter(({ startedAt }) => startedAt !== walk.startedAt), walk].slice(-REMEMBERED_WALKS)

export const lastStop = (
  walks: ReadonlyArray<Walk>,
  onMap: (id: string) => boolean,
): string | undefined => walks.at(-1)?.stops.findLast(onMap)

export const recordVisit = (visits: ReadonlyArray<string>, id: string): ReadonlyArray<string> =>
  visits.at(-1) === id ? visits : [...visits, id]

export const visitNumbers = (visits: ReadonlyArray<string>) => {
  const numbers = new Map<string, ReadonlyArray<number>>()

  for (const [index, id] of visits.entries())
    numbers.set(id, [...(numbers.get(id) ?? []), index + 1])

  return numbers
}

const round = (value: number) => Math.round(value * 10) / 10

const trailLeg = (from: Point, to: Point, { bend, spacing }: TrailCurve): TrailLeg => {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)

  if (length === 0) return { path: '', arrows: [] }

  const lift = Math.min(length * 0.18, bend)

  const control = {
    x: (from.x + to.x) / 2 + (dy / length) * lift,
    y: (from.y + to.y) / 2 - (dx / length) * lift,
  }

  const count = Math.max(1, Math.floor(length / spacing))

  const arrows = Array.from({ length: count }, (_, index) => {
    const t = (index + 0.5) / count
    const rest = 1 - t

    return {
      x: round(rest * rest * from.x + 2 * rest * t * control.x + t * t * to.x),
      y: round(rest * rest * from.y + 2 * rest * t * control.y + t * t * to.y),
      angle: round(
        (Math.atan2(
          rest * (control.y - from.y) + t * (to.y - control.y),
          rest * (control.x - from.x) + t * (to.x - control.x),
        ) *
          180) /
          Math.PI,
      ),
    }
  })

  return {
    path: `M${round(from.x)} ${round(from.y)}Q${round(control.x)} ${round(control.y)} ${round(to.x)} ${round(to.y)}`,
    arrows,
  }
}

export const trailLegs = (
  stops: ReadonlyArray<Point>,
  curve: TrailCurve,
): ReadonlyArray<TrailLeg> =>
  stops.slice(1).flatMap((to, index) => {
    const from = stops[index]

    return from ? [trailLeg(from, to, curve)] : []
  })
