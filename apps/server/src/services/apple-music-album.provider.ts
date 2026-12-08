import { Effect, Redacted, Schema } from 'effect'

import { type AppleMusicCredentials, signAppleMusicDeveloperToken } from './apple-music-token'
import type {
  MusicDataProvider,
  MusicScrapeInput,
  ProviderResult,
} from './music-link-scraper.service'
import { MusicScraperError } from './music-scraper-error'

type LookupFetch = (url: string, init: RequestInit) => Promise<Response>

const AlbumResponse = Schema.Struct({
  data: Schema.Array(
    Schema.Struct({
      type: Schema.Literal('albums'),
      id: Schema.NonEmptyString,
      attributes: Schema.Struct({
        name: Schema.NonEmptyString,
        artistName: Schema.NonEmptyString,
        artwork: Schema.Struct({ url: Schema.NonEmptyString }),
      }),
    }),
  ).check(Schema.isMaxLength(1)),
})

type FailurePhase =
  | 'input'
  | 'configuration'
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

  constructor(
    private readonly credentials: AppleMusicCredentials | undefined,
    private readonly lookupFetch: LookupFetch = fetch,
    private readonly subtle: Pick<SubtleCrypto, 'importKey' | 'sign'> = crypto.subtle,
  ) {}

  fetchLinks(input: MusicScrapeInput): Effect.Effect<ProviderResult, MusicScraperError> {
    const lookupFetch = this.lookupFetch
    const credentials = this.credentials
    const subtle = this.subtle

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

      if (!credentials) return yield* failure(503, 'configuration')

      const token = yield* signAppleMusicDeveloperToken(credentials, subtle)

      const lookup = new URL(
        `https://api.music.apple.com/v1/catalog/${country.toLowerCase()}/albums/${id}`,
      )

      const response = yield* Effect.tryPromise({
        try: async (signal) => {
          const result = await lookupFetch(lookup.href, {
            signal,
            redirect: 'manual',
            headers: { Authorization: `Bearer ${Redacted.value(token)}` },
          })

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

      const album = result.data[0]

      if (!album) return yield* failure(404, 'identity')

      if (album.id !== id) return yield* failure(502, 'identity')

      const artwork = URL.parse(
        album.attributes.artwork.url.replaceAll('{w}', '600').replaceAll('{h}', '600'),
      )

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
          title: album.attributes.name,
          artistName: album.attributes.artistName,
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
