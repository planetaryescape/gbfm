import { makeSpotifyLayer } from '@planetaryescape/opensound'
import { Context, Effect, Layer, Redacted } from 'effect'
import { FetchHttpClient } from 'effect/http'

import { ConfigService } from '@/services/config.service'

import { SpotifyPlaylistSnapshot, SpotifyPlaylistSnapshotLayer } from './spotify-playlist-snapshot'
import { SpotifySnapshotProvider, SpotifySnapshotProviderLayer } from './spotify-snapshot'

export const MAX_SPOTIFY_METADATA_BYTES = 1024 * 1024

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const isApproved = (input: string | URL | Request, init?: RequestInit) => {
  const raw = input instanceof Request ? input.url : input.toString()
  const url = URL.parse(raw)
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()

  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port) return false

  if (url.hostname === 'accounts.spotify.com')
    return method === 'POST' && url.pathname === '/api/token'

  return (
    url.hostname === 'api.spotify.com' &&
    method === 'GET' &&
    /^\/v1\/(?:tracks\/[A-Za-z0-9]+|playlists\/[A-Za-z0-9]+(?:\/tracks)?)$/.test(url.pathname)
  )
}

export const makeBoundedSpotifyFetch = (fetcher: Fetch): typeof globalThis.fetch =>
  Object.assign(
    async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (!isApproved(input, init)) throw new Error('Spotify destination rejected')

      const response = await fetcher(input, { ...init, redirect: 'manual' })

      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel()
        throw new Error('Spotify redirect rejected')
      }

      const length = response.headers.get('content-length')

      if (
        length !== null &&
        (!/^\d+$/.test(length) || Number(length) > MAX_SPOTIFY_METADATA_BYTES)
      ) {
        await response.body?.cancel()
        throw new Error('Spotify response rejected')
      }

      if (!response.body)
        return new Response(null, { status: response.status, headers: response.headers })

      const reader = response.body.getReader()
      const chunks: Array<Uint8Array> = []
      let size = 0
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined)

      const abort = () => {
        void reader.cancel().catch(() => undefined)
      }

      signal?.addEventListener('abort', abort, { once: true })

      try {
        if (signal?.aborted) throw new Error('Spotify request interrupted')

        while (true) {
          const part = await reader.read()

          if (signal?.aborted) throw new Error('Spotify request interrupted')

          if (part.done) break
          size += part.value.byteLength

          if (size > MAX_SPOTIFY_METADATA_BYTES) {
            await reader.cancel()
            throw new Error('Spotify response rejected')
          }

          chunks.push(part.value)
        }
      } finally {
        signal?.removeEventListener('abort', abort)
        reader.releaseLock()
      }

      const bytes = new Uint8Array(size)
      let offset = 0

      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.byteLength
      }

      return new Response(response.status === 204 || response.status === 205 ? null : bytes, {
        status: response.status,
        headers: response.headers,
      })
    },
    { preconnect: globalThis.fetch.preconnect },
  )

export const makeBoundedSpotifyLayer = (
  credentials: { readonly clientId: string; readonly clientSecret: Redacted.Redacted },
  fetcher: Fetch,
) =>
  makeSpotifyLayer({
    clientId: credentials.clientId,
    clientSecret: Redacted.value(credentials.clientSecret),
    retry: { maxRetries: 0 },
    httpClientLayer: FetchHttpClient.layer.pipe(
      Layer.provide(Layer.succeed(FetchHttpClient.Fetch, makeBoundedSpotifyFetch(fetcher))),
    ),
  })

export const makeBoundedSpotifySnapshots = Effect.fn('BoundedSpotifySnapshots.make')(function* (
  credentials: { readonly clientId: string; readonly clientSecret: Redacted.Redacted },
  fetcher: Fetch,
) {
  const context = yield* Layer.build(
    Layer.merge(SpotifySnapshotProviderLayer, SpotifyPlaylistSnapshotLayer).pipe(
      Layer.provide(makeBoundedSpotifyLayer(credentials, fetcher)),
    ),
  )

  return {
    metadata: Context.get(context, SpotifySnapshotProvider),
    playlistPage: Context.get(context, SpotifyPlaylistSnapshot).readPage,
  }
})

export class BoundedSpotifySnapshots extends Context.Service<
  BoundedSpotifySnapshots,
  Effect.Success<ReturnType<typeof makeBoundedSpotifySnapshots>>
>()('gbfm/BoundedSpotifySnapshots') {}

export const BoundedSpotifySnapshotsLayer = Layer.effect(
  BoundedSpotifySnapshots,
  Effect.gen(function* () {
    const config = yield* ConfigService
    const fetcher = yield* FetchHttpClient.Fetch

    return yield* makeBoundedSpotifySnapshots(
      {
        clientId: config.spotify.clientId,
        clientSecret: Redacted.make(config.spotify.clientSecret),
      },
      fetcher,
    )
  }),
)
