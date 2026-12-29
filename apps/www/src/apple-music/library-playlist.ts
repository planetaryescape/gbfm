import { Data, Effect, Schema } from 'effect'

import type { MusicKitInstance } from './sdk'

const PAGE_SIZE = 100

const MAX_PAGES = 100

const Resource = Schema.Struct({
  id: Schema.NonEmptyString,
  type: Schema.Literals(['library-songs', 'library-music-videos']),
  attributes: Schema.Struct({
    name: Schema.String,
    artistName: Schema.optionalKey(Schema.String),
    playParams: Schema.optionalKey(Schema.Struct({ catalogId: Schema.optionalKey(Schema.String) })),
  }),
})

const Response = Schema.Struct({
  data: Schema.Struct({
    data: Schema.Array(Resource),
    next: Schema.optionalKey(Schema.String),
    meta: Schema.optionalKey(
      Schema.Struct({
        total: Schema.optionalKey(
          Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
        ),
      }),
    ),
  }),
})

export interface LibraryPlaylistEntry {
  readonly libraryId: string
  readonly kind: 'song' | 'music-video'
  readonly title: string
  readonly artist: string | null
  readonly catalogId: string | null
}

export class LibraryPlaylistReadError extends Data.TaggedError('LibraryPlaylistReadError')<{
  readonly reason: 'unauthorized' | 'invalid-id' | 'request' | 'response' | 'pagination'
}> {}

type MusicKitReader = Pick<MusicKitInstance, 'isAuthorized' | 'api'>

const pagePath = (next: string, path: string): string | null => {
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('#')) return null
  const url = URL.parse(next, 'https://api.music.apple.com')

  if (!url || url.origin !== 'https://api.music.apple.com' || url.pathname !== path) return null
  const keys = [...url.searchParams.keys()]

  if (
    keys.some((key) => key !== 'offset' && key !== 'limit') ||
    url.searchParams.getAll('offset').length !== 1 ||
    url.searchParams.getAll('limit').length > 1
  )
    return null
  const offset = url.searchParams.get('offset')
  const limit = url.searchParams.get('limit')

  if (!offset || !/^[a-zA-Z0-9._~-]{1,256}$/.test(offset)) return null

  if (limit !== null && (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > PAGE_SIZE))
    return null
  url.searchParams.set('limit', String(PAGE_SIZE))
  url.searchParams.sort()

  return `${url.pathname}${url.search}`
}

/**
 * Supplies an owner-authorized import or refresh, not map membership or persistent credentials.
 * MusicKit authorization alone does not prove ownership. The caller must verify the editorial owner
 * and hold an identity lease through the read and use of its result.
 */
export const readLibraryPlaylist = (music: MusicKitReader, playlistId: string) =>
  Effect.gen(function* () {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,255}$/.test(playlistId))
      return yield* new LibraryPlaylistReadError({ reason: 'invalid-id' })

    const path = `/v1/me/library/playlists/${playlistId}/tracks`
    const visited = new Set<string>()
    const entries: Array<LibraryPlaylistEntry> = []
    let next = `${path}?limit=${PAGE_SIZE}`
    let total: number | undefined

    for (let page = 0; page < MAX_PAGES; page++) {
      if (!music.isAuthorized)
        return yield* new LibraryPlaylistReadError({ reason: 'unauthorized' })

      if (visited.has(next)) return yield* new LibraryPlaylistReadError({ reason: 'pagination' })
      visited.add(next)

      const raw = yield* Effect.tryPromise({
        try: (signal) => music.api.music(next, {}, { fetchOptions: { signal } }),
        catch: () => new LibraryPlaylistReadError({ reason: 'request' }),
      })

      if (!music.isAuthorized)
        return yield* new LibraryPlaylistReadError({ reason: 'unauthorized' })

      const response = yield* Schema.decodeUnknownEffect(Response)(raw).pipe(
        Effect.mapError(() => new LibraryPlaylistReadError({ reason: 'response' })),
      )

      const body = response.data

      if (body.data.length > PAGE_SIZE)
        return yield* new LibraryPlaylistReadError({ reason: 'pagination' })

      if (body.meta?.total !== undefined) {
        if (total !== undefined && total !== body.meta.total)
          return yield* new LibraryPlaylistReadError({ reason: 'pagination' })
        total = body.meta.total
      }

      for (const item of body.data)
        entries.push({
          libraryId: item.id,
          kind: item.type === 'library-songs' ? 'song' : 'music-video',
          title: item.attributes.name,
          artist: item.attributes.artistName ?? null,
          catalogId: item.attributes.playParams?.catalogId || null,
        })

      if (body.next === undefined) {
        if (total !== undefined && total !== entries.length)
          return yield* new LibraryPlaylistReadError({ reason: 'pagination' })

        return entries
      }

      const continuation = pagePath(body.next, path)

      if (!continuation || body.data.length === 0)
        return yield* new LibraryPlaylistReadError({ reason: 'pagination' })
      next = continuation
    }

    return yield* new LibraryPlaylistReadError({ reason: 'pagination' })
  })
