import type { LoopRegion } from './loop'

export interface WaveView {
  readonly start: number
  readonly size: number
}

const CLOSEST = 0.25

const LOOP_MARGIN = 0.15

const PROBES = 96

const BINS = 300

const within = (start: number, size: number, length: number): WaveView | null =>
  size >= length ? null : { start: Math.max(0, Math.min(length - size, start)), size }

export const zoomView = (view: WaveView, factor: number, anchor: number, length: number) => {
  const size = Math.max(CLOSEST, view.size / factor)

  return within(anchor - ((anchor - view.start) / view.size) * size, size, length)
}

export const panView = (view: WaveView, by: number, length: number) =>
  within(view.start + by, view.size, length)

export const frameLoop = ([start, end]: LoopRegion, length: number) => {
  const size = Math.max(CLOSEST, (end - start) * (1 + LOOP_MARGIN * 2))

  return within((start + end - size) / 2, size, length)
}

export const revealTime = (view: WaveView, at: number, length: number) => {
  if (at < view.start) return within(at, view.size, length)

  if (at > view.start + view.size) return within(at - view.size, view.size, length)

  return view
}

export const loudness = (samples: Float32Array, rate: number, from: number, to: number) => {
  const first = Math.max(0, Math.round(from * rate))
  const last = Math.min(samples.length, Math.max(first + 1, Math.round(to * rate)))
  const hop = Math.max(1, Math.floor((last - first) / PROBES))
  let sum = 0
  let count = 0

  for (let index = first; index < last; index += hop) {
    const value = samples[index] ?? 0
    sum += value * value
    count++
  }

  return count === 0 ? 0 : Math.sqrt(sum / count)
}

export const loudest = (buffers: ReadonlyArray<AudioBuffer>) =>
  Math.max(
    ...buffers.map((buffer) => {
      const samples = buffer.getChannelData(0)
      const step = buffer.duration / BINS

      const levels = Array.from({ length: BINS }, (_, index) =>
        loudness(samples, buffer.sampleRate, index * step, (index + 1) * step),
      ).sort((a, b) => a - b)

      return levels[Math.floor(BINS * 0.99)] ?? 0
    }),
  )
