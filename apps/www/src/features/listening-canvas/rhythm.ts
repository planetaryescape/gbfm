import { Schema } from 'effect'

const Seconds = Schema.Number.check(
  Schema.makeFilter((value) => Number.isFinite(value) && value >= 0),
)

const Tempo = Schema.Number.check(Schema.makeFilter((value) => Number.isFinite(value) && value > 0))

const PulseOption = Schema.Struct({
  bpm: Tempo,
  beatsPerBar: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 })),
})

export const CanvasRhythm = Schema.Struct({
  status: Schema.Literals(['candidate', 'review']),
  bpm: Schema.NullOr(Tempo),
  beatsPerBar: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }))),
  beats: Schema.Array(Seconds),
  downbeats: Schema.Array(Seconds),
  pulseOptions: Schema.optional(Schema.Array(PulseOption)),
}).check(Schema.makeFilter((value) => value.status !== 'candidate' || value.beatsPerBar !== null))

export type CanvasRhythm = typeof CanvasRhythm.Type

export const rhythmLabel = (rhythm: CanvasRhythm | undefined) => {
  if (!rhythm) return ''

  if (rhythm.pulseOptions && rhythm.pulseOptions.length > 1) {
    const options = [...rhythm.pulseOptions].sort((a, b) => a.bpm - b.bpm)
    const counts = options.map((option) => option.beatsPerBar).join(' or ')
    const tempos = options.map((option) => `~${Math.round(option.bpm)}`).join(' or ')

    return `${counts} pulses/bar · ${tempos} BPM`
  }

  const tempo = rhythm.bpm === null ? '' : `~${Math.round(rhythm.bpm)} BPM`

  if (rhythm.status !== 'candidate' || rhythm.beatsPerBar === null) return tempo

  const meter = `${rhythm.beatsPerBar} beats/bar (estimate)`

  return [tempo, meter].filter(Boolean).join(' · ')
}
