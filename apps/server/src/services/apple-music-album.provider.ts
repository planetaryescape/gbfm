import { Effect, Schema } from 'effect'

import type {
  MusicDataProvider,
  MusicScrapeInput,
  ProviderResult,
} from './music-link-scraper.service'
import { MusicScraperError } from './music-scraper-error'

type LookupFetch = (url: string, init: RequestInit) => Promise<Response>

const AlbumResponse = Schema.Struct({
  results: Schema.Array(
    Schema.Struct({
      wrapperType: Schema.Literal('collection'),
      collectionType: Schema.Literal('Album'),
      collectionId: Schema.Int.check(
        Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
      ),
      collectionName: Schema.NonEmptyString,
      artistName: Schema.NonEmptyString,
      artworkUrl100: Schema.String,
    }),
  ).check(Schema.isMaxLength(1)),
})

type FailurePhase =
  | 'input'
  | 'request'
  | 'request_type_error'
  | 'http'
  | 'body'
  | 'decode'
  | 'identity'
  | 'artwork'
  | 'timeout'

const failure = (statusCode: number, phase: FailurePhase) =>
  new MusicScraperError({
    provider: 'apple_music',
    statusCode,
    message: `Exact Apple Music album metadata unavailable (${phase}).`,
  })

export class AppleMusicAlbumProvider implements MusicDataProvider {
  readonly name = 'apple_music'

  constructor(private readonly lookupFetch: LookupFetch = fetch) {}

  fetchLinks(input: MusicScrapeInput): Effect.Effect<ProviderResult, MusicScraperError> {
    const lookupFetch = this.lookupFetch

    return Effect.gen(function* () {
      const source = input.url ? URL.parse(input.url) : null

      const path = source?.pathname.match(
        /^\/([a-z]{2})\/album\/(?:[^/]+\/)?(?:id)?([1-9][0-9]*)\/?$/i,
      )

      const country = path?.[1]
      const id = path?.[2]

      if (
        !source ||
        source.protocol !== 'https:' ||
        source.hostname !== 'music.apple.com' ||
        source.username ||
        source.password ||
        source.port ||
        source.searchParams.has('i') ||
        !country ||
        !id ||
        (input.entityType !== undefined && input.entityType !== 'album')
      )
        return yield* failure(400, 'input')

      const lookup = new URL('https://itunes.apple.com/lookup')
      lookup.searchParams.set('id', id)
      lookup.searchParams.set('entity', 'album')
      lookup.searchParams.set('country', country.toUpperCase())

      const response = yield* Effect.tryPromise({
        try: async (signal) => {
          const result = await lookupFetch(lookup.href, { signal, redirect: 'manual' })

          return {
            status: result.status,
            ok: result.ok,
            payload: result.ok ? await result.text() : '',
          }
        },
        catch: (error) =>
          failure(503, error instanceof TypeError ? 'request_type_error' : 'request'),
      })

      if (!response.ok) return yield* failure(response.status, 'http')

      const payload = response.payload

      if (new TextEncoder().encode(payload).byteLength > 64 * 1024)
        return yield* failure(502, 'body')

      const result = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(AlbumResponse))(
        payload,
      ).pipe(Effect.mapError(() => failure(502, 'decode')))

      const album = result.results[0]

      if (!album) return yield* failure(404, 'identity')

      if (String(album.collectionId) !== id) return yield* failure(502, 'identity')

      const artwork = URL.parse(album.artworkUrl100)

      if (
        !artwork ||
        artwork.protocol !== 'https:' ||
        !artwork.hostname.endsWith('.mzstatic.com') ||
        artwork.username ||
        artwork.password ||
        artwork.port
      )
        return yield* failure(502, 'artwork')

      return {
        links: [
          {
            platform: 'apple_music',
            url: source.href,
            scrapedAt: new Date(),
            metadata: { discoveredBy: 'apple_music', confidence: 'exact_source', externalId: id },
          },
        ],
        entityMeta: {
          title: album.collectionName,
          artistName: album.artistName,
          thumbnailUrl: artwork.href,
          type: 'album',
        },
      } satisfies ProviderResult
    }).pipe(
      Effect.timeoutOrElse({
        duration: '10 seconds',
        orElse: () => Effect.fail(failure(504, 'timeout')),
      }),
      Effect.tapError((error) => {
        if (error.statusCode === 400 || error.statusCode === 404) return Effect.void

        return Effect.logWarning('Apple Music album lookup failed').pipe(
          Effect.annotateLogs({
            provider: 'apple_music',
            statusCode: error.statusCode ?? 503,
            failure: error.message,
          }),
        )
      }),
      Effect.withSpan('musicScraper.appleMusicAlbum'),
    )
  }
}
