import { Schema } from 'effect'

const Seconds = Schema.Number.check(
  Schema.makeFilter((value) => Number.isFinite(value) && value >= 0),
)

const Tempo = Schema.Number.check(Schema.makeFilter((value) => Number.isFinite(value) && value > 0))

export const CanvasRhythm = Schema.Struct({
  status: Schema.Literals(['candidate', 'review']),
  bpm: Schema.NullOr(Tempo),
  beatsPerBar: Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 32 }))),
  beats: Schema.Array(Seconds),
  downbeats: Schema.Array(Seconds),
}).check(Schema.makeFilter((value) => value.status !== 'candidate' || value.beatsPerBar !== null))

export type CanvasRhythm = typeof CanvasRhythm.Type

export const rhythmLabel = (rhythm: CanvasRhythm | undefined) => {
  if (!rhythm) return ''

  const tempo = rhythm.bpm === null ? '' : `~${Math.round(rhythm.bpm)} BPM`

  if (rhythm.status !== 'candidate' || rhythm.beatsPerBar === null) return tempo

  const meter = `${rhythm.beatsPerBar} beats/bar (estimate)`

  return [tempo, meter].filter(Boolean).join(' · ')
}
