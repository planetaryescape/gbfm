import { Schema } from 'effect'

import type { LoopRegion } from './loop'
import { CanvasRhythm } from './rhythm'

export const PARTS = ['drums', 'bass', 'vocals', 'other'] as const

export type Part = (typeof PARTS)[number]

export type ByPart<A> = Readonly<Record<Part, A>>

export const PART_NAMES: ByPart<string> = {
  drums: 'Drums',
  bass: 'Bass',
  vocals: 'Voice',
  other: 'Other',
}

export const byPart = <A>(make: (part: Part) => A): ByPart<A> => ({
  drums: make('drums'),
  bass: make('bass'),
  vocals: make('vocals'),
  other: make('other'),
})

export interface CanvasTrack {
  readonly id: string
  readonly entityId?: string
  readonly source?: 'stems' | 'preview'
  readonly title: string
  readonly artist: string
  readonly notes?: ReadonlyArray<CanvasProse>
  readonly annotated?: boolean
  readonly related?: ReadonlyArray<string>
  readonly observation?: string
  readonly area?: string
  readonly rhythm?: CanvasRhythm
  readonly loop?: LoopRegion
  readonly x: number
  readonly y: number
  readonly rgb: readonly [number, number, number]
  readonly share: ByPart<number>
  readonly links: {
    readonly spotify: string
    readonly apple?: string
    readonly deezer?: string
  }
}

export const CanvasPlaylistTrack = Schema.Struct({
  id: Schema.String,
  recordingId: Schema.NonEmptyString,
  aliases: Schema.Array(Schema.String),
  title: Schema.String,
  artist: Schema.String,
  spotify: Schema.String,
  apple: Schema.optional(Schema.String),
})

export type CanvasPlaylistTrack = typeof CanvasPlaylistTrack.Type

export const CanvasPlaylistSnapshotLink = Schema.Struct({
  platform: Schema.String,
  url: Schema.String,
})

export const CanvasPlaylistSnapshotTrack = Schema.Struct({
  trackId: Schema.String,
  position: Schema.Number,
  title: Schema.String,
  artistNames: Schema.Array(Schema.String),
  coverImageUrl: Schema.NullOr(Schema.String),
  links: Schema.Array(CanvasPlaylistSnapshotLink),
})

export const CanvasPlaylistSnapshot = Schema.Struct({
  revision: Schema.Number,
  tracks: Schema.Array(CanvasPlaylistSnapshotTrack),
})

export type CanvasPlaylistSnapshotTrack = typeof CanvasPlaylistSnapshotTrack.Type

export type CanvasPlaylistSnapshot = typeof CanvasPlaylistSnapshot.Type

const CanvasLoop = Schema.Tuple([Schema.Number, Schema.Number]).check(
  Schema.makeFilter(
    ([start, end]) => Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start,
  ),
)

export const CanvasPresentation = Schema.Struct({
  tracks: Schema.Record(
    Schema.String,
    Schema.Struct({
      share: Schema.Struct({
        drums: Schema.Number,
        bass: Schema.Number,
        vocals: Schema.Number,
        other: Schema.Number,
      }),
      rgb: Schema.Tuple([Schema.Number, Schema.Number, Schema.Number]),
      rhythm: Schema.optional(CanvasRhythm),
      loop: Schema.optional(CanvasLoop),
    }),
  ),
})

export type CanvasPresentation = typeof CanvasPresentation.Type

export interface CanvasLink {
  readonly text: string
  readonly href: string
}

export type CanvasProse = string | ReadonlyArray<string | CanvasLink>

export interface CanvasSection {
  readonly x: number
  readonly y?: number
  readonly area?: string
  readonly width?: number
  readonly title: string
  readonly body: ReadonlyArray<CanvasProse>
}

export interface CanvasOrigin {
  readonly cover: string
  readonly alt: string
  readonly body: CanvasProse
}

export interface CanvasDefinition {
  readonly name: string
  readonly title: ReadonlyArray<string>
  readonly lead: CanvasProse
  readonly origin: CanvasOrigin
  readonly intro: ReadonlyArray<CanvasProse>
  readonly sections: ReadonlyArray<CanvasSection>
  readonly contrast?: string
  readonly tracks: ReadonlyArray<CanvasTrack>
}

const Level = Schema.Array(Schema.Number)

export const CanvasPeaks = Schema.Record(
  Schema.String,
  Schema.Struct({ drums: Level, bass: Level, vocals: Level, other: Level }),
)

export type CanvasPeaks = typeof CanvasPeaks.Type
