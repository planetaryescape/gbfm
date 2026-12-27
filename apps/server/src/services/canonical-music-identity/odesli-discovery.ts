import { Effect, Option, Schema } from 'effect'

import type { MusicPlatform } from '@/db/music-entity.schema'

import { parseMusicSource } from './music-source'

export class MusicLinkDiscoveryError extends Schema.TaggedError<MusicLinkDiscoveryError>()(
  'MusicLinkDiscoveryError',
  { reason: Schema.Literals(['invalid_input', 'invalid_response', 'not_found', 'unavailable']) },
) {}

const platforms = {
  spotify: 'spotify',
  youtube: 'youtube',
  youtubeMusic: 'youtube_music',
  appleMusic: 'apple_music',
  tidal: 'tidal',
  deezer: 'deezer',
  amazonMusic: 'amazon_music',
  soundcloud: 'soundcloud',
  bandcamp: 'bandcamp',
} satisfies Readonly<Record<string, MusicPlatform>>

const link = Schema.Struct({
  url: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2048)),
  entityUniqueId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
})

const entity = Schema.Struct({
  type: Schema.Literals(['song', 'album']),
})

const responseSchema = Schema.Struct({
  entityUniqueId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  linksByPlatform: Schema.Record(Schema.String, link),
  entitiesByUniqueId: Schema.Record(Schema.String, entity),
})

const maxBytes = 1024 * 1024

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export type DiscoveredMusicLink = {
  readonly platform: MusicPlatform
  readonly url: string
  readonly sourceKey: string
}

export const makeOdesliTrackDiscovery = (fetcher: Fetch, budgetMs = 12_000) =>
  Effect.fn('OdesliTrackDiscovery.read')(function* (input: {
    readonly sourceKey: string
  }): Effect.fn.Return<ReadonlyArray<DiscoveredMusicLink>, MusicLinkDiscoveryError> {
    const key = Schema.decodeUnknownOption(
      Schema.String.check(Schema.isPattern(/^spotify:track:[A-Za-z0-9]{1,256}$/)),
    )(input.sourceKey)

    if (Option.isNone(key)) return yield* new MusicLinkDiscoveryError({ reason: 'invalid_input' })

    const id = key.value.slice('spotify:track:'.length)

    const source = yield* parseMusicSource(`https://open.spotify.com/track/${id}`, 'track').pipe(
      Effect.mapError(() => new MusicLinkDiscoveryError({ reason: 'invalid_input' })),
    )

    const endpoint = new URL('https://api.song.link/v1-alpha.1/links')
    endpoint.searchParams.set('url', source.canonicalUrl)
    endpoint.searchParams.set('userCountry', 'US')

    const network = yield* Effect.tryPromise({
      try: async (signal) => {
        const response = await fetcher(endpoint, { signal, redirect: 'manual' })

        if (response.status === 404) {
          await response.body?.cancel()

          return { status: 'not_found' as const }
        }

        if (!response.ok || (response.status >= 300 && response.status < 400)) {
          await response.body?.cancel()

          return { status: 'unavailable' as const }
        }

        const length = response.headers.get('content-length')

        if (length !== null && (!/^\d+$/.test(length) || Number(length) > maxBytes)) {
          await response.body?.cancel()

          return { status: 'invalid_response' as const }
        }

        if (!response.body) return { status: 'invalid_response' as const }

        const reader = response.body.getReader()
        const chunks: Array<Uint8Array> = []
        let size = 0

        const abort = () => {
          void reader.cancel().catch(() => undefined)
        }

        signal.addEventListener('abort', abort, { once: true })

        try {
          if (signal.aborted) throw new Error('Discovery interrupted')

          while (true) {
            const part = await reader.read()

            if (signal.aborted) throw new Error('Discovery interrupted')

            if (part.done) break
            size += part.value.byteLength

            if (size > maxBytes) {
              await reader.cancel()

              return { status: 'invalid_response' as const }
            }

            chunks.push(part.value)
          }
        } finally {
          signal.removeEventListener('abort', abort)
          reader.releaseLock()
        }

        const bytes = new Uint8Array(size)
        let offset = 0

        for (const chunk of chunks) {
          bytes.set(chunk, offset)
          offset += chunk.byteLength
        }

        return { status: 'ready' as const, bytes }
      },
      catch: () => new MusicLinkDiscoveryError({ reason: 'unavailable' }),
    }).pipe(Effect.timeoutOption(budgetMs))

    if (Option.isNone(network)) return yield* new MusicLinkDiscoveryError({ reason: 'unavailable' })

    if (network.value.status !== 'ready')
      return yield* new MusicLinkDiscoveryError({ reason: network.value.status })

    const json = yield* Effect.try({
      try: () =>
        JSON.parse(
          new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(network.value.bytes),
        ),
      catch: () => new MusicLinkDiscoveryError({ reason: 'invalid_response' }),
    })

    const decoded = yield* Schema.decodeUnknownEffect(responseSchema)(json).pipe(
      Effect.mapError(() => new MusicLinkDiscoveryError({ reason: 'invalid_response' })),
    )

    const entries = Object.entries(decoded.linksByPlatform)

    if (entries.length > 32 || Object.keys(decoded.entitiesByUniqueId).length > 64)
      return yield* new MusicLinkDiscoveryError({ reason: 'invalid_response' })

    if (decoded.entitiesByUniqueId[decoded.entityUniqueId]?.type !== 'song')
      return yield* new MusicLinkDiscoveryError({ reason: 'invalid_response' })

    const spotify = decoded.linksByPlatform['spotify']

    if (!spotify || spotify.entityUniqueId !== decoded.entityUniqueId)
      return yield* new MusicLinkDiscoveryError({ reason: 'invalid_response' })

    const confirmed = yield* parseMusicSource(spotify.url, 'track').pipe(
      Effect.mapError(() => new MusicLinkDiscoveryError({ reason: 'invalid_response' })),
    )

    if (confirmed.sourceKey !== source.sourceKey)
      return yield* new MusicLinkDiscoveryError({ reason: 'invalid_response' })

    const links: Array<DiscoveredMusicLink> = []

    for (const [name, value] of entries) {
      const platform = Object.entries(platforms).find(([key]) => key === name)?.[1]

      if (!platform) continue

      if (decoded.entitiesByUniqueId[value.entityUniqueId]?.type !== 'song')
        return yield* new MusicLinkDiscoveryError({ reason: 'invalid_response' })

      const parsed = yield* parseMusicSource(value.url, 'track').pipe(
        Effect.mapError(() => new MusicLinkDiscoveryError({ reason: 'invalid_response' })),
      )

      if (
        parsed.platform !== platform &&
        !(platform === 'youtube_music' && parsed.platform === 'youtube')
      )
        return yield* new MusicLinkDiscoveryError({ reason: 'invalid_response' })

      if (parsed.sourceKey === source.sourceKey) continue
      links.push({
        platform,
        url: platform === 'youtube_music' ? parsed.normalizedUrl : parsed.canonicalUrl,
        sourceKey: parsed.sourceKey,
      })
    }

    return links
  })
