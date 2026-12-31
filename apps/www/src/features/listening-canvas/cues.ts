import type { Part } from './contracts'

type Note = readonly [frequency: number, delay: number]

const STEM_PITCH: Readonly<Record<Part, number>> = {
  drums: 392,
  bass: 294,
  vocals: 587,
  other: 494,
}

const LEVEL = 0.12

const LENGTH = 0.07

export const switchCue = (on: boolean): ReadonlyArray<Note> =>
  on
    ? [
        [440, 0],
        [660, 0.05],
      ]
    : [
        [660, 0],
        [440, 0.05],
      ]

export const skipCue = (offset: number): ReadonlyArray<Note> => [[offset > 0 ? 784 : 523, 0]]

export const stemCue = (part: Part, on: boolean): ReadonlyArray<Note> => [
  [on ? STEM_PITCH[part] : STEM_PITCH[part] / 2, 0],
]

export const soloCue = (part: Part, on: boolean): ReadonlyArray<Note> => {
  const pitch = STEM_PITCH[part]
  const notes = on ? [pitch, pitch * 1.5] : [pitch * 1.5, pitch]

  return notes.map((frequency, index) => [frequency, index * 0.05])
}

export const createCues = () => {
  let context: AudioContext | null = null

  return {
    play: (notes: ReadonlyArray<Note>, volume: number) => {
      if (volume <= 0) return

      context ??= new AudioContext()
      void context.resume()

      for (const [frequency, delay] of notes) {
        const start = context.currentTime + delay
        const tone = context.createOscillator()
        const gain = context.createGain()

        tone.type = 'triangle'
        tone.frequency.value = frequency
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(LEVEL * volume, start + 0.004)
        gain.gain.exponentialRampToValueAtTime(0.0001, start + LENGTH)
        tone.connect(gain).connect(context.destination)
        tone.start(start)
        tone.stop(start + LENGTH)
      }
    },
    dispose: () => {
      void context?.close()
      context = null
    },
  }
}
