import { Effect, Option, Schema } from 'effect'

import { McpToolError } from '@/mcp/contracts'
import type { ImportArtworkRequest } from '@/mcp/music-import/artwork'

import { parseMusicSource } from './music-source'
import type { SpotifySourceSnapshotProvider } from './spotify-snapshot'

const sourceKey = Schema.String.check(
  Schema.isPattern(/^spotify:(track|playlist):[A-Za-z0-9]{1,256}$/),
)

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Spotify artwork source unavailable.' })

export const makeSpotifyArtworkSource = (
  provider: SpotifySourceSnapshotProvider,
): NonNullable<ImportArtworkRequest['resolveSourceArtwork']> =>
  Effect.fn('SpotifyArtworkSource.resolve')(function* (input) {
    if (input.entityType !== 'track' && input.entityType !== 'playlist') return yield* unavailable()
    const key = Schema.decodeUnknownOption(sourceKey)(input.sourceKey)

    if (Option.isNone(key)) return yield* unavailable()
    const prefix = `spotify:${input.entityType}:`

    if (!key.value.startsWith(prefix)) return yield* unavailable()

    const source = yield* parseMusicSource(
      `https://open.spotify.com/${input.entityType}/${key.value.slice(prefix.length)}`,
      input.entityType,
    ).pipe(Effect.mapError(unavailable))

    if (source.sourceKey !== key.value) return yield* unavailable()

    const snapshot = yield* provider
      .readSource({ source, entityType: input.entityType })
      .pipe(Effect.mapError(unavailable))

    return snapshot.imageUrl ?? null
  })
