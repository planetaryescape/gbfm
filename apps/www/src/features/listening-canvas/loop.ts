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

export const snapLoopToGrid = (
  from: number,
  to: number,
  length: number,
  beats: ReadonlyArray<number>,
): LoopRegion | null => {
  const nearest = (at: number) =>
    beats
      .filter((beat) => beat >= 0 && beat <= length && Math.abs(beat - at) <= REACH)
      .sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]

  const start = nearest(Math.min(from, to))
  const end = nearest(Math.max(from, to))

  return start !== undefined && end !== undefined && end > start ? [start, end] : null
}

export const snapToHit = (
  at: number,
  length: number,
  channels: ReadonlyArray<Float32Array>,
  rate: number,
) => {
  if (channels.length === 0 || at < EDGE || at > length - EDGE)
    return Math.max(0, Math.min(length, at))

  const hop = Math.round(rate * HOP)
  const first = Math.round((at - REACH) * rate)
  const frames = Math.floor((2 * REACH) / HOP) - 2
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
