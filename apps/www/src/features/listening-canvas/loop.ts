export type LoopRegion = readonly [start: number, end: number]

export const playhead = (
  elapsed: number,
  length: number,
  looping: boolean,
  region: LoopRegion | null,
) => {
  const at = Math.max(0, elapsed)
  const [start, end] = looping && region ? region : [0, length]

  if (at < end) return at

  return looping ? start + ((at - start) % (end - start)) : end
}

const EDGE = 0.15

const REACH = 0.14

const HOP = 0.005

export type LoopGrip = 'start' | 'end' | 'move'

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value))

export const adjustLoop = (
  [start, end]: LoopRegion,
  grip: LoopGrip,
  at: number,
  length: number,
  shortest: number,
): LoopRegion => {
  if (grip === 'start') return [clamp(at, 0, end - shortest), end]

  if (grip === 'end') return [start, clamp(at, start + shortest, length)]

  const from = clamp(at, 0, length - (end - start))

  return [from, from + end - start]
}

export const nearestBeat = (
  at: number,
  length: number,
  beats: ReadonlyArray<number>,
  reach = REACH,
) =>
  beats
    .filter((beat) => beat >= 0 && beat <= length && Math.abs(beat - at) <= Math.min(REACH, reach))
    .sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]

export const snapLoopToGrid = (
  from: number,
  to: number,
  length: number,
  beats: ReadonlyArray<number>,
  reach = REACH,
): LoopRegion | null => {
  const start = nearestBeat(Math.min(from, to), length, beats, reach)
  const end = nearestBeat(Math.max(from, to), length, beats, reach)

  return start !== undefined && end !== undefined && end > start ? [start, end] : null
}

export const snapToHit = (
  at: number,
  length: number,
  channels: ReadonlyArray<Float32Array>,
  rate: number,
  furthest = REACH,
) => {
  const reach = Math.min(REACH, furthest)

  if (channels.length === 0 || at < EDGE || at > length - EDGE)
    return Math.max(0, Math.min(length, at))

  const hop = Math.round(rate * HOP)
  const first = Math.round((at - reach) * rate)
  const frames = Math.floor((2 * reach) / HOP) - 2
  let strongest = 0
  let found = at
  let level: number | null = null

  for (let frame = 0; frame < frames; frame++) {
    let sum = 0

    for (let index = first + frame * hop; index < first + (frame + 1) * hop; index++) {
      let value = 0

      for (const channel of channels) value += channel[index] ?? 0

      sum += value * value
    }

    const energy = Math.log(sum / hop + 1e-5)
    const before: number = level ?? energy

    if (energy - before > strongest) {
      strongest = energy - before
      found = (first + frame * hop) / rate
    }

    level = before + (energy - before) * 0.4
  }

  return found
}
