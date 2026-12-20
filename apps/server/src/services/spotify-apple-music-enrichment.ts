import {
  type AppleAuthError,
  AppleHttpError,
  AppleResponseError,
  AppleTransportError,
  Song,
  developerToken,
  type CatalogError,
} from '@planetaryescape/opensound/apple-effect'
import { Context, Effect, Layer, type Redacted, Schema } from 'effect'
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from 'effect/http'

import type { AppleMusicCredentials } from './apple-music-token'
import type { ScrapedLink } from './music-link-scraper.service'
import {
  normalizeSpotifyIsrc,
  normalizeSpotifyMetadata,
  type SpotifySourceCandidate,
} from './spotify.service'

const CatalogId = Schema.String.check(Schema.isPattern(/^[1-9][0-9]*$/))

const AlbumResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      id: CatalogId,
      type: Schema.Literal('albums'),
      attributes: Schema.Struct({
        name: Schema.NonEmptyString,
        artistName: Schema.NonEmptyString,
        upc: Schema.String,
        url: Schema.String,
      }),
    }),
  ),
  next: Schema.optional(Schema.String),
})

const SongsResponse = Schema.Struct({
  data: Schema.Array(Song),
  next: Schema.optional(Schema.String),
})

const readCatalog = <S extends Schema.Constraint>(
  entityType: 'albums' | 'songs',
  identifier: 'upc' | 'isrc',
  value: string,
  token: Effect.Effect<Redacted.Redacted, AppleAuthError>,
  schema: S,
) =>
  Effect.gen(function* () {
    const client = HttpClient.withScope(yield* HttpClient.HttpClient)
    const url = new URL(`https://api.music.apple.com/v1/catalog/za/${entityType}`)
    url.searchParams.set(`filter[${identifier}]`, value)
    const bearer = yield* token

    return yield* HttpClientRequest.get(url).pipe(
      HttpClientRequest.bearerToken(bearer),
      client.execute,
      Effect.mapError(() => new AppleTransportError()),
      Effect.flatMap(
        HttpClientResponse.matchStatus({
          200: (response) =>
            HttpClientResponse.schemaBodyJson(schema)(response).pipe(
              Effect.mapError(() => new AppleResponseError()),
            ),
          orElse: ({ status }) =>
            Effect.fail(new AppleHttpError({ status, retryAfterSeconds: undefined })),
        }),
      ),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: 'manual' }),
      Effect.scoped,
    )
  })

export const albumsByUpc = (
  upc: string,
  token: Effect.Effect<Redacted.Redacted, AppleAuthError>,
): Effect.Effect<
  ReadonlyArray<(typeof AlbumResponse.Type.data)[number]>,
  CatalogError,
  HttpClient.HttpClient
> => {
  if (!/^(?:[0-9]{12}|[0-9]{13}|[0-9]{14})$/.test(upc)) return Effect.fail(new AppleResponseError())

  return readCatalog('albums', 'upc', upc, token, AlbumResponse).pipe(
    Effect.flatMap((response) => {
      const exact = response.data.filter(
        ({ attributes }) => attributes.upc.padStart(14, '0') === upc.padStart(14, '0'),
      )

      if (
        response.next !== undefined ||
        response.data.some(({ attributes }) => !/^\d{12,14}$/.test(attributes.upc)) ||
        exact.some((album) => !safeCatalogUrl(album.attributes.url, 'album', album.id))
      )
        return Effect.fail(new AppleResponseError())

      return Effect.succeed(exact)
    }),
  )
}

export const songsByIsrc = (
  isrc: string,
  token: Effect.Effect<Redacted.Redacted, AppleAuthError>,
): Effect.Effect<ReadonlyArray<Song>, CatalogError, HttpClient.HttpClient> => {
  if (!/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc)) return Effect.fail(new AppleResponseError())

  return readCatalog('songs', 'isrc', isrc, token, SongsResponse).pipe(
    Effect.flatMap((response) => {
      if (
        response.next !== undefined ||
        response.data.some(
          (song) =>
            song.attributes.isrc !== isrc || !safeCatalogUrl(song.attributes.url, 'track', song.id),
        )
      )
        return Effect.fail(new AppleResponseError())

      return Effect.succeed(response.data)
    }),
  )
}

const sameMetadata = (left: string, right: string) =>
  normalizeSpotifyMetadata(left).length > 0 &&
  normalizeSpotifyMetadata(left) === normalizeSpotifyMetadata(right)

const safeCatalogUrl = (value: string, entityType: 'track' | 'album', id: string) => {
  const url = URL.parse(value)

  if (
    !url ||
    url.protocol !== 'https:' ||
    url.hostname !== 'music.apple.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !url.pathname.startsWith('/za/')
  )
    return null

  if (entityType === 'album') {
    if (url.search || !new RegExp(`^/za/album/(?:[^/]+/)?${id}/?$`).test(url.pathname)) return null
  } else {
    const songPath = new RegExp(`^/za/song/(?:[^/]+/)?${id}/?$`).test(url.pathname)
    const albumPath = /^\/za\/album\/(?:[^/]+\/)?[1-9][0-9]*\/?$/.test(url.pathname)

    if (url.searchParams.getAll('i').length > 1) return null

    if (!songPath && !(albumPath && url.searchParams.get('i') === id)) return null

    if ([...url.searchParams.keys()].some((key) => key !== 'i')) return null

    if (url.searchParams.getAll('i').length > 1) return null

    if (url.searchParams.has('i') && url.searchParams.get('i') !== id) return null
  }

  return url.href
}

export class SpotifyAppleMusicEnrichment extends Context.Service<
  SpotifyAppleMusicEnrichment,
  {
    readonly lookup: (candidate: SpotifySourceCandidate) => Effect.Effect<ScrapedLink | null>
  }
>()('SpotifyAppleMusicEnrichment') {}

export const spotifyAppleMusicEnrichmentLayer = (
  credentials: AppleMusicCredentials | undefined,
): Layer.Layer<SpotifyAppleMusicEnrichment> => {
  if (!credentials)
    return Layer.succeed(SpotifyAppleMusicEnrichment, { lookup: () => Effect.succeed(null) })

  const token = developerToken(credentials)

  return Layer.effect(
    SpotifyAppleMusicEnrichment,
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient

      const lookup = Effect.fn('appleMusic.spotifyImportLookup')(function* (
        candidate: SpotifySourceCandidate,
      ): Effect.fn.Return<ScrapedLink | null, CatalogError> {
        if (candidate.crossPlatformEnrichment === 'forbidden') return null

        let match: { id: string; url: string; identifier: string; confidence: string } | undefined

        if (candidate.entityType === 'track') {
          const isrc = normalizeSpotifyIsrc(candidate.isrc ?? '')

          if (
            !/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/.test(isrc) ||
            !candidate.albumTitle ||
            candidate.durationMs === undefined ||
            candidate.trackNumber === undefined
          )
            return null

          const songs = yield* songsByIsrc(isrc, token).pipe(
            Effect.provideService(HttpClient.HttpClient, client),
          )

          const matches = songs.filter(
            ({ attributes }) =>
              attributes.isrc === isrc &&
              sameMetadata(candidate.title, attributes.name) &&
              sameMetadata(candidate.artists, attributes.artistName) &&
              sameMetadata(candidate.albumTitle ?? '', attributes.albumName) &&
              attributes.durationInMillis !== undefined &&
              Math.abs(attributes.durationInMillis - (candidate.durationMs ?? 0)) <= 2000 &&
              attributes.trackNumber === candidate.trackNumber,
          )

          if (matches.length !== 1) return null
          const song = matches[0]

          if (!song) return null
          match = {
            id: song.id,
            url: song.attributes.url,
            identifier: isrc,
            confidence: 'exact_isrc',
          }
        } else {
          const upc = candidate.upc

          if (!upc || !/^(?:[0-9]{12}|[0-9]{13}|[0-9]{14})$/.test(upc)) return null

          const albums = yield* albumsByUpc(upc, token).pipe(
            Effect.provideService(HttpClient.HttpClient, client),
          )

          if (albums.length !== 1) return null
          const album = albums[0]

          if (
            !album ||
            !sameMetadata(candidate.title, album.attributes.name) ||
            !sameMetadata(candidate.artists, album.attributes.artistName)
          )
            return null
          match = {
            id: album.id,
            url: album.attributes.url,
            identifier: upc,
            confidence: 'exact_upc',
          }
        }

        const url = safeCatalogUrl(match.url, candidate.entityType, match.id)

        if (!url) return null

        return {
          platform: 'apple_music',
          url,
          scrapedAt: new Date(),
          metadata: {
            discoveredBy: 'apple_music',
            confidence: match.confidence,
            externalId: match.id,
            storefront: 'za',
            matchedIdentifiers: {
              [candidate.entityType === 'track' ? 'isrc' : 'upc']: match.identifier,
            },
          },
        }
      })

      return {
        lookup: (candidate) =>
          lookup(candidate).pipe(
            Effect.timeoutOrElse({ duration: '5 seconds', orElse: () => Effect.succeed(null) }),
            Effect.catch(() => Effect.succeed(null)),
          ),
      }
    }),
  ).pipe(Layer.provide(FetchHttpClient.layer))
}
