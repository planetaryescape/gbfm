import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import { Effect, Option, Result, Schema } from 'effect'

import { makeDatabaseClient } from '@/db/layer'
import type { CommandAuthority } from '@/mcp/command-authority'
import type { OperationKey, OperationResult } from '@/mcp/operations/store'

import {
  spotifyRefreshNormalizedInput,
  type GuardedSpotifyCoupledItem,
  type GuardedSpotifyRefreshInput,
} from './guarded-spotify-refresh'
import { parseMusicSource } from './music-source'

const links = Schema.Array(
  Schema.Struct({
    platform: Schema.String,
    url: Schema.String,
    metadata: Schema.NullOr(Schema.String),
  }),
).check(Schema.isMaxLength(32))

const metadata = Schema.fromJsonString(
  Schema.Struct({ confidence: Schema.optionalKey(Schema.String) }),
)

export type GuardedSpotifyPlaylistSyncInput = {
  readonly key: OperationKey
  readonly checkpoint: ReturnType<typeof CommandAuthority.of>['checkpoint']
  readonly playlistId: string
  readonly expectedRevision: number
  readonly overwriteFields: ReadonlyArray<'title' | 'description'>
  readonly artworkDelivery: 'preserve' | 'best_effort'
  readonly coupled: GuardedSpotifyCoupledItem
}

export type GuardedSpotifyPlaylistSyncResult =
  | {
      readonly status:
        | 'source_link_missing'
        | 'unsupported_source'
        | 'access_denied'
        | 'unavailable'
        | 'conflict'
    }
  | { readonly status: 'refresh'; readonly sourceKey: string; readonly result: OperationResult }

export const spotifyPlaylistSyncNormalizedInput = (
  input: GuardedSpotifyPlaylistSyncInput,
  sourceKey: string,
) =>
  spotifyRefreshNormalizedInput(
    {
      target: {
        entityType: 'playlist',
        entityId: input.playlistId,
        expectedRevision: input.expectedRevision,
        overwriteFields: input.overwriteFields,
      },
      mode: 'refresh',
      artworkDelivery: input.artworkDelivery,
      coupled: input.coupled,
    },
    sourceKey,
  )

export const makeGuardedSpotifyPlaylistSync = (dependencies: {
  readonly database: D1Database
  readonly refresh: (input: GuardedSpotifyRefreshInput) => Effect.Effect<OperationResult>
}) => {
  const db = makeDatabaseClient(dependencies.database)

  return Effect.fn('GuardedSpotifyPlaylistSync.execute')(function* (
    input: GuardedSpotifyPlaylistSyncInput,
  ): Effect.fn.Return<GuardedSpotifyPlaylistSyncResult> {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
      return { status: 'conflict' }

    const checkpoint = yield* input
      .checkpoint(['catalogue:write', 'catalogue:import', 'providers:read', 'playlists:write'])
      .pipe(Effect.result)

    if (Result.isFailure(checkpoint))
      return {
        status: checkpoint.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
      }

    if (
      checkpoint.success.actorId !== input.key.actorId ||
      checkpoint.success.clientId !== input.key.clientId ||
      checkpoint.success.resource !== input.key.resource
    )
      return { status: 'access_denied' }

    const authorized = yield* Effect.tryPromise({
      try: () => input.coupled.authorize(checkpoint.success),
      catch: () => false,
    }).pipe(Effect.result)

    if (Result.isFailure(authorized)) return { status: 'unavailable' }

    if (!authorized.success) return { status: 'access_denied' }

    const found = yield* Effect.tryPromise({
      try: async () => ({
        target: await db.get(sql`SELECT revision FROM music_playlists
          WHERE id=${input.playlistId} AND (${checkpoint.success.liveGuard})`),
        links: await db.all(sql`SELECT platform,url,metadata FROM music_entity_links
          WHERE entity_type='playlist' AND entityId=${input.playlistId} AND status='verified'
          ORDER BY verifiedAt IS NULL,verifiedAt,scrapedAt IS NULL,scrapedAt,createdAt,id LIMIT 33`),
      }),
      catch: () => false,
    }).pipe(Effect.result)

    if (Result.isFailure(found)) return { status: 'unavailable' }

    if (!found.success.target) return { status: 'access_denied' }

    const target = Schema.decodeUnknownOption(Schema.Struct({ revision: Schema.Int }))(
      found.success.target,
    )

    if (Option.isNone(target)) return { status: 'unavailable' }

    const parsed = Schema.decodeUnknownOption(links)(found.success.links)

    if (Option.isNone(parsed)) return { status: 'unavailable' }

    let exact: (typeof parsed.value)[number] | undefined

    for (const link of parsed.value) {
      if (link.metadata === null) continue
      const decoded = Schema.decodeUnknownOption(metadata)(link.metadata)

      if (Option.isNone(decoded)) return { status: 'unavailable' }

      if (decoded.value.confidence === 'exact_source') {
        exact = link
        break
      }
    }

    if (!exact)
      return {
        status:
          target.value.revision === input.expectedRevision ? 'source_link_missing' : 'conflict',
      }

    if (exact.platform !== 'spotify') return { status: 'unsupported_source' }
    const source = yield* parseMusicSource(exact.url, 'playlist').pipe(Effect.result)

    if (Result.isFailure(source) || source.success.platform !== 'spotify')
      return { status: 'unavailable' }

    const result = yield* dependencies.refresh({
      key: input.key,
      checkpoint: input.checkpoint,
      target: {
        entityType: 'playlist',
        entityId: input.playlistId,
        expectedRevision: input.expectedRevision,
        overwriteFields: input.overwriteFields,
      },
      sourceUrl: source.success.canonicalUrl,
      mode: 'refresh',
      artworkDelivery: input.artworkDelivery,
      coupled: input.coupled,
    })

    return { status: 'refresh', sourceKey: source.success.sourceKey, result }
  })
}
