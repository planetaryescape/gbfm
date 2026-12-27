import { Playlists, type SpotifyRequestError } from '@planetaryescape/opensound'
import { Context, Data, Effect, Layer, Option, Schema } from 'effect'

import { parseMusicSource } from './music-source'

export class SpotifyPlaylistSnapshotError extends Data.TaggedError('SpotifyPlaylistSnapshotError')<{
  readonly reason: 'invalid_input' | 'invalid_response' | 'changed' | 'unavailable'
}> {}

const boundedString = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048))

const playlist = Schema.Struct({
  id: boundedString,
  snapshot_id: boundedString,
  external_urls: Schema.Struct({ spotify: boundedString }),
  tracks: Schema.Struct({ total: Schema.Int }),
})

const page = Schema.Struct({
  offset: Schema.Int,
  total: Schema.Int,
  items: Schema.Array(Schema.Struct({ is_local: Schema.Boolean, track: Schema.Unknown })).check(
    Schema.isMaxLength(50),
  ),
})

const track = Schema.Struct({
  type: Schema.Literal('track'),
  id: boundedString,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  external_urls: Schema.Struct({ spotify: boundedString }),
  artists: Schema.Array(
    Schema.Struct({
      name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
    }),
  ).check(Schema.isMaxLength(50)),
})

const trackKind = Schema.Struct({ type: Schema.optionalKey(Schema.String) })

type PlaylistTransport = {
  readonly getPlaylist: (id: string) => Effect.Effect<unknown, SpotifyRequestError>
  readonly getPlaylistItems: (
    id: string,
    options: { readonly offset: number; readonly limit: number },
  ) => Effect.Effect<unknown, SpotifyRequestError>
}

export type SpotifyPlaylistPageInput = {
  readonly sourceKey: string
  readonly offset: number
  readonly limit: number
  readonly expectedSnapshotVersion?: string
}

export type SpotifyPlaylistSnapshotPage = {
  readonly sourceKey: string
  readonly canonicalUrl: string
  readonly snapshotVersion: string
  readonly total: number
  readonly offset: number
  readonly nextOffset: number | null
  readonly items: ReadonlyArray<
    | { readonly position: number; readonly kind: 'unavailable' }
    | {
        readonly position: number
        readonly kind: 'track'
        readonly sourceKey: string
        readonly canonicalUrl: string
        readonly title: string
        readonly artistNames: ReadonlyArray<string>
      }
  >
}

const invalidResponse = () => new SpotifyPlaylistSnapshotError({ reason: 'invalid_response' })

const unavailable = () => new SpotifyPlaylistSnapshotError({ reason: 'unavailable' })

export const makeSpotifyPlaylistSnapshot = (transport: PlaylistTransport, budgetMs = 15_000) =>
  Effect.fn('SpotifyPlaylistSnapshot.readPage')(function* (
    input: SpotifyPlaylistPageInput,
  ): Effect.fn.Return<SpotifyPlaylistSnapshotPage, SpotifyPlaylistSnapshotError> {
    if (
      !Number.isSafeInteger(input.offset) ||
      input.offset < 0 ||
      input.offset > 100_000 ||
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > 50 ||
      (input.offset > 0 && input.expectedSnapshotVersion === undefined) ||
      (input.expectedSnapshotVersion !== undefined &&
        (input.expectedSnapshotVersion.length === 0 || input.expectedSnapshotVersion.length > 2048))
    )
      return yield* new SpotifyPlaylistSnapshotError({ reason: 'invalid_input' })

    const key = Schema.decodeUnknownOption(
      Schema.String.check(Schema.isPattern(/^spotify:playlist:[A-Za-z0-9]{1,256}$/)),
    )(input.sourceKey)

    if (Option.isNone(key))
      return yield* new SpotifyPlaylistSnapshotError({ reason: 'invalid_input' })

    const id = key.value.slice('spotify:playlist:'.length)

    const source = yield* parseMusicSource(
      `https://open.spotify.com/playlist/${id}`,
      'playlist',
    ).pipe(Effect.mapError(() => new SpotifyPlaylistSnapshotError({ reason: 'invalid_input' })))

    if (source.platform !== 'spotify' || source.externalId !== id || source.sourceKey !== key.value)
      return yield* new SpotifyPlaylistSnapshotError({ reason: 'invalid_input' })

    const read = Effect.gen(function* () {
      const beforeRaw = yield* transport.getPlaylist(id).pipe(Effect.mapError(unavailable))

      const before = yield* Schema.decodeUnknownEffect(playlist)(beforeRaw).pipe(
        Effect.mapError(invalidResponse),
      )

      if (before.id !== id || before.tracks.total < 0) return yield* invalidResponse()

      if (
        input.expectedSnapshotVersion !== undefined &&
        input.expectedSnapshotVersion !== before.snapshot_id
      )
        return yield* new SpotifyPlaylistSnapshotError({ reason: 'changed' })

      const returnedSource = yield* parseMusicSource(before.external_urls.spotify, 'playlist').pipe(
        Effect.mapError(invalidResponse),
      )

      if (returnedSource.sourceKey !== source.sourceKey || before.tracks.total > 100_000)
        return yield* invalidResponse()

      const pageRaw = yield* transport
        .getPlaylistItems(id, {
          offset: input.offset,
          limit: input.limit,
        })
        .pipe(Effect.mapError(unavailable))

      const decoded = yield* Schema.decodeUnknownEffect(page)(pageRaw).pipe(
        Effect.mapError(invalidResponse),
      )

      if (
        decoded.offset !== input.offset ||
        decoded.total !== before.tracks.total ||
        decoded.items.length > input.limit
      )
        return yield* invalidResponse()

      const afterRaw = yield* transport.getPlaylist(id).pipe(Effect.mapError(unavailable))

      const after = yield* Schema.decodeUnknownEffect(playlist)(afterRaw).pipe(
        Effect.mapError(invalidResponse),
      )

      if (
        after.id !== before.id ||
        after.snapshot_id !== before.snapshot_id ||
        after.tracks.total !== before.tracks.total
      )
        return yield* new SpotifyPlaylistSnapshotError({ reason: 'changed' })

      const items: Array<SpotifyPlaylistSnapshotPage['items'][number]> = []

      for (const [index, item] of decoded.items.entries()) {
        const position = input.offset + index
        const parsed = Schema.decodeUnknownOption(track)(item.track)

        if (item.is_local) {
          items.push({ position, kind: 'unavailable' })
          continue
        }

        if (Option.isNone(parsed)) {
          const kind = Schema.decodeUnknownOption(trackKind)(item.track)

          if (Option.isSome(kind) && kind.value.type === 'track') return yield* invalidResponse()
          items.push({ position, kind: 'unavailable' })
          continue
        }

        const trackSource = yield* parseMusicSource(
          parsed.value.external_urls.spotify,
          'track',
        ).pipe(Effect.mapError(invalidResponse))

        if (trackSource.platform !== 'spotify' || trackSource.externalId !== parsed.value.id)
          return yield* invalidResponse()
        items.push({
          position,
          kind: 'track',
          sourceKey: trackSource.sourceKey,
          canonicalUrl: trackSource.canonicalUrl,
          title: parsed.value.name,
          artistNames: parsed.value.artists.map((artist) => artist.name),
        })
      }

      const next = input.offset + decoded.items.length

      if (next < decoded.total && decoded.items.length === 0) return yield* invalidResponse()

      if (next > decoded.total) return yield* invalidResponse()

      return {
        sourceKey: source.sourceKey,
        canonicalUrl: source.canonicalUrl,
        snapshotVersion: before.snapshot_id,
        total: decoded.total,
        offset: input.offset,
        nextOffset: next < decoded.total ? next : null,
        items,
      }
    })

    const result = yield* read.pipe(Effect.timeoutOption(budgetMs))

    if (Option.isNone(result)) return yield* unavailable()

    return result.value
  })

export class SpotifyPlaylistSnapshot extends Context.Service<
  SpotifyPlaylistSnapshot,
  { readonly readPage: ReturnType<typeof makeSpotifyPlaylistSnapshot> }
>()('gbfm/SpotifyPlaylistSnapshot') {}

export const SpotifyPlaylistSnapshotLayer = Layer.effect(
  SpotifyPlaylistSnapshot,
  Effect.map(Playlists, (playlists) => ({ readPage: makeSpotifyPlaylistSnapshot(playlists) })),
)
