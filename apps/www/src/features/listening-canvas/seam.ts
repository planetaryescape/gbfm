import type { LoopRegion } from './loop'

export interface SeamPlan {
  readonly start: number
  readonly end: number
  readonly frames: number
  readonly edge: 'tail' | 'head' | 'bridge'
}

export const planSeam = (rate: number, length: number, region: LoopRegion): SeamPlan | null => {
  if (
    !Number.isFinite(rate) ||
    rate <= 0 ||
    !Number.isSafeInteger(length) ||
    length <= 0 ||
    !region.every(Number.isFinite)
  )
    return null

  const start = Math.max(0, Math.round(region[0] * rate))
  const end = Math.min(length, Math.round(region[1] * rate))
  const frames = Math.min(Math.round(rate * 0.025), Math.floor((end - start) / 8))

  if (frames < 2) return null

  if (start >= frames) return { start, end, frames, edge: 'tail' }

  if (length - end >= frames) return { start, end, frames, edge: 'head' }

  return {
    start,
    end,
    frames: Math.min(frames, Math.max(2, Math.round(rate * 0.003))),
    edge: 'bridge',
  }
}

export const smoothSeam = (samples: Float32Array, plan: SeamPlan): Float32Array<ArrayBuffer> => {
  const result = new Float32Array(samples)
  const { start, end, frames, edge } = plan
  const boundary = ((samples[start] ?? 0) + (samples[end - 1] ?? 0)) / 2

  for (let index = 0; index < frames; index++) {
    const incoming = (1 - Math.cos((Math.PI * index) / (frames - 1))) / 2
    const outgoing = 1 - incoming

    if (edge === 'tail') {
      result[end - frames + index] =
        (samples[end - frames + index] ?? 0) * outgoing +
        (samples[start - frames + index] ?? 0) * incoming
    } else if (edge === 'head') {
      result[start + index] =
        (samples[end + index] ?? 0) * outgoing + (samples[start + index] ?? 0) * incoming
    } else {
      result[end - frames + index] =
        (samples[end - frames + index] ?? 0) * outgoing + boundary * incoming
      result[start + index] = boundary * outgoing + (samples[start + index] ?? 0) * incoming
    }
  }

  return result
}

export const prepareLoopBuffer = (
  context: BaseAudioContext,
  buffer: AudioBuffer,
  plan: SeamPlan,
): AudioBuffer => {
  const prepared = context.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate)

  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    prepared.copyToChannel(smoothSeam(buffer.getChannelData(channel), plan), channel)
  }

  return prepared
}
