import { Context, Effect, Layer } from 'effect'
import { expect, test } from 'vitest'

import { Database, makeDatabaseClient } from '@/db/layer'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { DatabaseError } from '@/errors'
import {
  CanonicalMusicIdentity,
  CanonicalMusicIdentityLayer,
} from '@/services/canonical-music-identity'
import { MusicCoverImageFetcher } from '@/services/canonical-music-identity/artwork-delivery'
import { ConfigService, createConfig } from '@/services/config.service'
import { MusicLinkScraperService } from '@/services/music-link-scraper.service'
import { S3Service } from '@/services/s3.service'
import { createMigratedD1Database } from '@/test/migrate-d1'
import { makeTestS3Service } from '@/test/s3'

import { resolveSpotifyTrack } from './spotify-import-resolver.service'

test('legacy Spotify import and canonical import converge on one source identity', async () => {
  const resource = await createMigratedD1Database()
  const db = makeDatabaseClient(resource.database)
  const url = 'https://open.spotify.com/track/ConcurrentCanonical123'

  try {
    await seedMusicLookups(db)

    const deps = Layer.mergeAll(
      Layer.succeed(Database, db),
      Layer.succeed(ConfigService, createConfig()),
      Layer.succeed(S3Service, makeTestS3Service()),
      Layer.succeed(MusicCoverImageFetcher, fetch),
      Layer.succeed(MusicLinkScraperService, {
        scrape: () => Effect.never,
        discoverCrossPlatformLinks: () => Effect.never,
      }),
    )

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(CanonicalMusicIdentityLayer.pipe(Layer.provide(deps)))
          const identity = Context.get(context, CanonicalMusicIdentity)

          const [canonical, legacy] = yield* Effect.all(
            [
              identity.importProviderEntity({
                snapshot: { entityType: 'track', sourceUrl: url, title: 'Concurrent' },
                origin: 'spotify_import',
                artworkDelivery: 'preserve',
              }),
              Effect.tryPromise({
                try: () =>
                  resolveSpotifyTrack(db, {
                    spotifyTrackId: 'ConcurrentCanonical123',
                    title: 'Concurrent',
                    artistNames: [],
                    artistSpotifyIds: [],
                    albumName: null,
                    albumSpotifyId: null,
                    albumImageUrl: null,
                    trackUrl: url,
                    previewUrl: null,
                    durationMs: null,
                    trackNumber: null,
                  }),
                catch: () =>
                  new DatabaseError({
                    message: 'Spotify resolver failed',
                    operation: 'insert',
                    table: 'music_entity_links',
                  }),
              }),
            ],
            { concurrency: 2 },
          )

          expect(canonical.entity.id).toBe(legacy.trackId)

          const count = yield* Effect.promise(() =>
            resource.database
              .prepare(
                `SELECT count(*) AS n FROM music_entity_links WHERE entity_type='track' AND url=?`,
              )
              .bind(url)
              .first(),
          )

          expect(count).toEqual({ n: 1 })
        }),
      ),
    )
  } finally {
    await resource.dispose()
  }
})
