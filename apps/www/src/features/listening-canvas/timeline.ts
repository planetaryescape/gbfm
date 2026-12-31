import type { CanvasRhythm } from './rhythm'

export interface TimelineTick {
  readonly time: number
  readonly kind: 'second' | 'beat' | 'bar'
  readonly label: string
}

export const timelineTicks = (
  length: number,
  width: number,
  rhythm?: CanvasRhythm,
): ReadonlyArray<TimelineTick> => {
  if (!Number.isFinite(length) || length <= 0 || !Number.isFinite(width) || width <= 0) return []
  const spacing = (length * 70) / width

  const step =
    [1, 2, 5, 10, 15, 30, 60].find((value) => value >= spacing) ?? Math.ceil(spacing / 60) * 60

  const ticks: Array<TimelineTick> = []

  for (let time = 0; time <= length; time += step) {
    ticks.push({
      time,
      kind: 'second',
      label: `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`,
    })
  }

  if (!rhythm?.bpm) return ticks

  const bars =
    rhythm.status === 'candidate' && (rhythm.pulseOptions?.length ?? 0) < 2
      ? rhythm.downbeats.filter((time) => time <= length)
      : []

  let lastLabel = -Infinity

  for (const [index, time] of bars.entries()) {
    const x = (time / length) * width
    const label = x - lastLabel >= 60 ? `${index + 1}` : ''

    if (label) lastLabel = x
    ticks.push({ time, kind: 'bar', label })
  }

  for (const time of rhythm.beats) {
    if (time <= length && !bars.some((bar) => Math.abs(bar - time) < 0.03)) {
      ticks.push({ time, kind: 'beat', label: '' })
    }
  }

  return ticks
}
