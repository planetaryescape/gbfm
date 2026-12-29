import { Option, Schema } from 'effect'

const Layout = Schema.Record(Schema.String, Schema.Tuple([Schema.Number, Schema.Number]))

const Playlist = Schema.Array(Schema.String)

export type CanvasLayout = typeof Layout.Type

const stored = <A>(key: string, schema: Schema.Codec<A, string>, fallback: A) => ({
  read: (): A => {
    try {
      return Option.getOrElse(
        Schema.decodeUnknownOption(schema)(localStorage.getItem(key)),
        () => fallback,
      )
    } catch {
      return fallback
    }
  },
  write: (value: A) => {
    try {
      localStorage.setItem(key, Schema.encodeSync(schema)(value))
    } catch {
      return
    }
  },
})

export const canvasStorage = (name: string) => ({
  layout: stored(`gbfm:canvas:${name}:layout`, Schema.fromJsonString(Layout), {}),
  playlist: stored(`gbfm:canvas:${name}:playlist`, Schema.fromJsonString(Playlist), []),
  volume: stored('gbfm:canvas:volume', Schema.fromJsonString(Schema.Number), 1),
})

export type CanvasStorage = ReturnType<typeof canvasStorage>
