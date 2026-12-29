import { Option, Schema } from 'effect'

const Layout = Schema.Record(Schema.String, Schema.Tuple([Schema.Number, Schema.Number]))

const Playlist = Schema.Array(Schema.String)

const StoredPlaylist = Schema.fromJsonString(Playlist)

export type CanvasLayout = typeof Layout.Type

export const PlaylistTarget = Schema.Struct({
  provider: Schema.Literal('spotify'),
  playlistId: Schema.NonEmptyString,
  name: Schema.String,
})

export type PlaylistTarget = typeof PlaylistTarget.Type

export interface PlaylistScope {
  readonly identity: string
  readonly contentId: string
}

type PlaylistStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const browserStorage = (): PlaylistStorage | null => {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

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

const legacyPlaylistKey = (name: string) => `gbfm:canvas:${name}:playlist`

const scopedPrefix = (name: string, scope: PlaylistScope) =>
  `gbfm:canvas:${name}:${encodeURIComponent(scope.contentId)}:${encodeURIComponent(scope.identity)}`

const scopedPlaylistKey = (name: string, scope: PlaylistScope) =>
  `${scopedPrefix(name, scope)}:playlist`

const scopedTargetKey = (name: string, scope: PlaylistScope) =>
  `${scopedPrefix(name, scope)}:target`

const playlistKey = (name: string, scope: PlaylistScope) =>
  scope.identity === 'anonymous' ? legacyPlaylistKey(name) : scopedPlaylistKey(name, scope)

const decodePlaylist = (raw: string | null): ReadonlyArray<string> | null => {
  if (raw === null) return null
  const decoded = Schema.decodeUnknownOption(StoredPlaylist)(raw)

  if (Option.isNone(decoded)) return null

  return [...new Set(decoded.value)]
}

export const playlistStorage = (name: string, scope: PlaylistScope) => ({
  read: (storage: PlaylistStorage | null = browserStorage()): ReadonlyArray<string> => {
    if (!storage) return []

    try {
      const key = playlistKey(name, scope)
      const current = decodePlaylist(storage.getItem(key))

      if (current !== null || scope.identity === 'anonymous') return current ?? []

      const legacy = decodePlaylist(storage.getItem(legacyPlaylistKey(name)))

      if (legacy === null) return []

      try {
        storage.setItem(scopedPlaylistKey(name, scope), Schema.encodeSync(StoredPlaylist)(legacy))
        storage.removeItem(legacyPlaylistKey(name))
      } catch {
        return legacy
      }

      return legacy
    } catch {
      return []
    }
  },
  write: (ids: ReadonlyArray<string>, storage: PlaylistStorage | null = browserStorage()) => {
    if (!storage) return false

    try {
      storage.setItem(
        playlistKey(name, scope),
        Schema.encodeSync(StoredPlaylist)([...new Set(ids)]),
      )

      return true
    } catch {
      return false
    }
  },
})

export const playlistTargetStorage = (name: string, scope: PlaylistScope) => ({
  read: (storage: PlaylistStorage | null = browserStorage()): PlaylistTarget | null => {
    if (!storage) return null

    try {
      const raw = storage.getItem(scopedTargetKey(name, scope))

      if (raw === null) return null
      const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(PlaylistTarget))(raw)

      return Option.getOrUndefined(decoded) ?? null
    } catch {
      return null
    }
  },
  write: (target: PlaylistTarget | null, storage: PlaylistStorage | null = browserStorage()) => {
    if (!storage) return false

    try {
      if (target === null) storage.removeItem(scopedTargetKey(name, scope))
      else
        storage.setItem(
          scopedTargetKey(name, scope),
          Schema.encodeSync(Schema.fromJsonString(PlaylistTarget))(target),
        )

      return true
    } catch {
      return false
    }
  },
})

export const canvasStorage = (name: string) => ({
  layout: stored(`gbfm:canvas:${name}:layout`, Schema.fromJsonString(Layout), {}),
  volume: stored('gbfm:canvas:volume', Schema.fromJsonString(Schema.Number), 1),
})

export type CanvasStorage = ReturnType<typeof canvasStorage>
