import { Schema } from 'effect'

export const PARTS = ['drums', 'bass', 'vocals', 'other'] as const

export type Part = (typeof PARTS)[number]

export type ByPart<A> = Readonly<Record<Part, A>>

export const PART_NAMES: ByPart<string> = {
  drums: 'Drums',
  bass: 'Bass',
  vocals: 'Voice',
  other: 'Sample',
}

export const byPart = <A>(make: (part: Part) => A): ByPart<A> => ({
  drums: make('drums'),
  bass: make('bass'),
  vocals: make('vocals'),
  other: make('other'),
})

export interface CanvasTrack {
  readonly id: string
  readonly title: string
  readonly artist: string
  readonly prompt: string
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
  title: Schema.String,
  artist: Schema.String,
  spotify: Schema.String,
  apple: Schema.optional(Schema.String),
})

export type CanvasPlaylistTrack = typeof CanvasPlaylistTrack.Type

export const canvasPlaylistTrack = (track: CanvasTrack): CanvasPlaylistTrack => ({
  id: track.id,
  title: track.title,
  artist: track.artist,
  spotify: track.links.spotify,
  ...(track.links.apple === undefined ? null : { apple: track.links.apple }),
})

export interface CanvasLink {
  readonly text: string
  readonly href: string
}

export type CanvasProse = string | ReadonlyArray<string | CanvasLink>

export interface CanvasSection {
  readonly x: number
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
  readonly tracks: ReadonlyArray<CanvasTrack>
}

const Level = Schema.Array(Schema.Number)

export const CanvasPeaks = Schema.Record(
  Schema.String,
  Schema.Struct({ drums: Level, bass: Level, vocals: Level, other: Level }),
)

export type CanvasPeaks = typeof CanvasPeaks.Type
