import { Playlists, Tracks, type SpotifyRequestError } from '@planetaryescape/opensound'
import { Context, Effect, Layer, Option, Schema } from 'effect'

import { omitUndefined } from '@/lib/omit-undefined'

import type { CanonicalReadOnlySnapshotProvider } from './contract'
import {
  type MusicIdentityError,
  MusicIdentityInvalidSnapshot,
  MusicIdentityProviderRejected,
  MusicIdentityProviderUnavailable,
} from './errors'
import { parseMusicSource, type ParsedMusicSource } from './music-source'
import type { ProviderMusicSnapshot } from './source-result'

export interface SpotifySourceSnapshotProvider extends CanonicalReadOnlySnapshotProvider {
  readonly readSource: (input: {
    readonly entityType: 'track' | 'playlist'
    readonly source: ParsedMusicSource
  }) => Effect.Effect<ProviderMusicSnapshot, MusicIdentityError>
}

const title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500))

const description = Schema.String.check(Schema.isMaxLength(5000))

const candidate = Schema.Struct({
  entityType: Schema.Literals(['track', 'album', 'playlist']),
  externalId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  title,
  url: Schema.String.check(Schema.isMaxLength(2048)),
  description: Schema.optionalKey(description),
  imageUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
  artistNames: Schema.optionalKey(Schema.Array(title).check(Schema.isMaxLength(50))),
})

const image = Schema.Struct({ url: Schema.String.check(Schema.isMaxLength(2048)) })

const playlistCandidate = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  name: title,
  description: Schema.NullOr(description),
  external_urls: Schema.Struct({ spotify: Schema.String.check(Schema.isMaxLength(2048)) }),
  images: Schema.optionalKey(Schema.Array(image).check(Schema.isMaxLength(30))),
})

const trackCandidate = Schema.Struct({
  id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  name: title,
  external_urls: Schema.Struct({ spotify: Schema.String.check(Schema.isMaxLength(2048)) }),
  album: Schema.optionalKey(
    Schema.Struct({ images: Schema.Array(image).check(Schema.isMaxLength(30)) }),
  ),
  artists: Schema.optionalKey(
    Schema.Array(Schema.Struct({ name: title })).check(Schema.isMaxLength(50)),
  ),
})

const spotifyArtwork = (value: string | undefined) => {
  if (!value) return undefined
  const url = URL.parse(value)

  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port)
    return undefined

  if (
    url.hostname === 'i.scdn.co' ||
    url.hostname === 'mosaic.scdn.co' ||
    url.hostname.endsWith('.spotifycdn.com')
  )
    return url.toString()

  return undefined
}

const unavailable = () =>
  new MusicIdentityProviderUnavailable({
    provider: 'spotify',
    message: 'Spotify snapshot unavailable.',
  })

const spotifyHttpFailure = Schema.Struct({
  _tag: Schema.Literal('SpotifyHttpError'),
  status: Schema.Number,
})

const normalizeRequest = <E>(request: Effect.Effect<unknown, E>) =>
  request.pipe(
    Effect.mapError((error) => {
      const failure = Schema.decodeUnknownOption(spotifyHttpFailure)(error)

      if (Option.isSome(failure) && (failure.value.status === 400 || failure.value.status === 404))
        return new MusicIdentityProviderRejected({
          provider: 'spotify',
          reason: failure.value.status === 404 ? 'not_found' : 'invalid_request',
          message: 'Spotify source was rejected.',
        })

      return unavailable()
    }),
  )

export const makeSpotifySnapshotProvider = (
  tracks: { readonly getTrack: (id: string) => Effect.Effect<unknown, SpotifyRequestError> },
  playlists: { readonly getPlaylist: (id: string) => Effect.Effect<unknown, SpotifyRequestError> },
  budgetMs = 15_000,
): SpotifySourceSnapshotProvider => {
  const readSource = Effect.fn('CanonicalSpotifySnapshot.readSource')(function* ({
    entityType,
    source,
  }: {
    readonly entityType: 'track' | 'playlist'
    readonly source: ParsedMusicSource
  }) {
    if (
      source.platform !== 'spotify' ||
      source.externalId === null ||
      source.sourceEntityType !== entityType
    )
      return yield* new MusicIdentityProviderUnavailable({
        provider: 'spotify',
        message: 'This snapshot transport supports exact Spotify track and playlist sources.',
      })

    const request =
      entityType === 'playlist'
        ? normalizeRequest(
            playlists.getPlaylist(source.externalId).pipe(
              Effect.flatMap((raw) =>
                Schema.decodeUnknownEffect(playlistCandidate)(raw).pipe(
                  Effect.map((value) =>
                    omitUndefined({
                      entityType: 'playlist',
                      externalId: value.id,
                      title: value.name,
                      url: value.external_urls.spotify,
                      description: value.description ?? undefined,
                      imageUrl: spotifyArtwork(value.images?.[0]?.url),
                    }),
                  ),
                ),
              ),
            ),
          )
        : normalizeRequest(
            tracks.getTrack(source.externalId).pipe(
              Effect.flatMap((raw) =>
                Schema.decodeUnknownEffect(trackCandidate)(raw).pipe(
                  Effect.map((value) =>
                    omitUndefined({
                      entityType: 'track',
                      externalId: value.id,
                      title: value.name,
                      url: value.external_urls.spotify,
                      imageUrl: spotifyArtwork(value.album?.images[0]?.url),
                      artistNames: value.artists?.map((artist) => artist.name),
                    }),
                  ),
                ),
              ),
            ),
          )

    const response = yield* request.pipe(Effect.timeoutOption(budgetMs))

    if (Option.isNone(response))
      return yield* new MusicIdentityProviderUnavailable({
        provider: 'spotify',
        message: 'Spotify snapshot timed out.',
      })

    const decoded = yield* Schema.decodeUnknownEffect(candidate)(response.value).pipe(
      Effect.mapError(
        () => new MusicIdentityInvalidSnapshot({ message: 'Invalid Spotify snapshot.' }),
      ),
    )

    const returnedSource = yield* parseMusicSource(decoded.url, entityType)

    if (
      decoded.entityType !== entityType ||
      decoded.externalId !== source.externalId ||
      returnedSource.sourceKey !== source.sourceKey
    )
      return yield* new MusicIdentityInvalidSnapshot({
        message: 'Spotify snapshot identity mismatch.',
      })

    return omitUndefined({
      entityType: decoded.entityType,
      sourceUrl: source.canonicalUrl,
      title: decoded.title,
      description: decoded.description,
      imageUrl: decoded.imageUrl,
      artistNames: decoded.artistNames,
    })
  })

  return {
    readSource,
    prepareSnapshot: Effect.fn('CanonicalSpotifySnapshot.prepare')(function* ({ target, source }) {
      if (target.entityType !== 'track' && target.entityType !== 'playlist')
        return yield* unavailable()

      return yield* readSource({ entityType: target.entityType, source })
    }),
  }
}

export class SpotifySnapshotProvider extends Context.Service<
  SpotifySnapshotProvider,
  SpotifySourceSnapshotProvider
>()('gbfm/SpotifySnapshotProvider') {}

export const SpotifySnapshotProviderLayer = Layer.effect(
  SpotifySnapshotProvider,
  Effect.gen(function* () {
    const tracks = yield* Tracks
    const playlists = yield* Playlists

    return makeSpotifySnapshotProvider(tracks, playlists)
  }),
)
