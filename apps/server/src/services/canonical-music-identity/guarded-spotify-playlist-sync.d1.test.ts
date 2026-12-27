import { AuthSession } from '@gbfm/api/middleware/auth'
import { sql } from 'drizzle-orm'
import { Context, Effect, Layer } from 'effect'
import { expect, test } from 'vitest'

import { Database, makeDatabaseClient } from '@/db/layer'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { makeSessionCommandAuthority } from '@/mcp/command-authority'
import { MusicImportArtwork, MusicImportArtworkLayer } from '@/mcp/music-import/artwork'
import { McpArtworkStoreLayer } from '@/mcp/operations/staged-store'
import { ConfigService, createConfig } from '@/services/config.service'
import { S3Service } from '@/services/s3.service'
import { createMigratedD1Database } from '@/test/migrate-d1'
import { makeTestS3Service } from '@/test/s3'

import { MusicCoverImageFetcher } from './artwork-delivery'
import {
  makeGuardedSpotifyPlaylistSync,
  spotifyPlaylistSyncNormalizedInput,
} from './guarded-spotify-playlist-sync'
import { makeGuardedSpotifyRefresh } from './guarded-spotify-refresh'
import { parseMusicSource } from './music-source'
import { CanonicalMusicIdentityRepository } from './repository'
import { makeSpotifyArtworkSource } from './spotify-artwork-source'
import { makeSpotifySnapshotProvider } from './spotify-snapshot'

test('sync distinguishes absent source and atomically refreshes with recoverable artwork', async () => {
  const resource = await createMigratedD1Database()
  const d1 = resource.database
  const db = makeDatabaseClient(d1)

  try {
    await seedMusicLookups(db)
    await d1.batch([
      d1.prepare(`INSERT INTO user(id,name,email,created_at,updated_at,role,banned)
        VALUES ('admin','Admin','playlist-sync@example.test',1,1,'admin',0)`),
      d1
        .prepare(`INSERT INTO session(id,token,user_id,expires_at,created_at,updated_at)
        VALUES ('s','playlist-sync-session','admin',?,1,1)`)
        .bind(Date.now() + 3_600_000),
      d1.prepare(`INSERT INTO music_playlists(id,title,coverImageUrl,slug,createdAt,updatedAt)
        VALUES ('p','Old title','https://i.scdn.co/image/old','p',1,1),('missing','Missing',NULL,'missing',1,1)`),
      d1.prepare(`INSERT INTO music_tracks(id,title,slug,createdAt,updatedAt)
        VALUES ('progress','Progress','progress',1,1)`),
    ])

    const authority = await Effect.runPromise(
      makeSessionCommandAuthority.pipe(
        Effect.provideService(AuthSession, {
          user: { id: 'admin', name: 'Admin', email: 'playlist-sync@example.test' },
          session: { id: 's', createdAt: new Date() },
        }),
        Effect.provideService(Database, db),
        Effect.provideService(ConfigService, createConfig()),
      ),
    )

    const checkpoint = await Effect.runPromise(
      authority.checkpoint([
        'catalogue:write',
        'catalogue:import',
        'providers:read',
        'playlists:write',
      ]),
    )

    const url = 'https://open.spotify.com/playlist/Sync123'
    const source = await Effect.runPromise(parseMusicSource(url, 'playlist'))
    const repo = new CanonicalMusicIdentityRepository(db)
    await Effect.runPromise(repo.claim(source, 'owner', new Date(), 3_600_000))
    await d1
      .prepare(`UPDATE music_source_identities SET state='resolved',owner_token=NULL,
      lease_expires_at=NULL,entity_type='playlist',entity_id='p',resolved_at=1 WHERE source_key=?`)
      .bind(source.sourceKey)
      .run()
    await d1
      .prepare(`INSERT INTO music_entity_links(id,entity_type,entityId,platform,url,status,metadata,createdAt,updatedAt)
      VALUES ('l','playlist','p','spotify',?,'verified',?,1,1)`)
      .bind(url, JSON.stringify({ confidence: 'exact_source' }))
      .run()
    let providerCalls = 0

    const provider = makeSpotifySnapshotProvider(
      { getTrack: () => Effect.never },
      {
        getPlaylist: () =>
          Effect.sync(() => {
            providerCalls++

            return {
              id: 'Sync123',
              name: 'New title',
              description: null,
              external_urls: { spotify: url },
              images: [{ url: 'https://i.scdn.co/image/new' }],
            }
          }),
      },
    )

    const refresh = makeGuardedSpotifyRefresh({ database: d1, provider, now: Date.now })
    const sync = makeGuardedSpotifyPlaylistSync({ database: d1, refresh })

    const coupled = {
      normalizedInput: { operation: 'fixture-sync' },
      authorize: async (current: typeof checkpoint) =>
        Boolean(
          await db.get(sql`SELECT 1 FROM music_playlists WHERE id='p' AND (${current.liveGuard})`),
        ),
      build: ({ ctx, fence }: Parameters<Parameters<typeof sync>[0]['coupled']['build']>[0]) => ({
        statements: [
          ctx.prepare(sql`UPDATE music_tracks SET revision=revision+1,last_operation_id=${ctx.attemptId}
          WHERE id='progress' AND revision=0 AND (${fence})`),
        ],
        assertApplied: sql`EXISTS (SELECT 1 FROM music_tracks WHERE id='progress' AND revision=1
          AND last_operation_id=${ctx.attemptId})`,
        result: { checkpointed: true },
      }),
    }

    const command = {
      key: { ...checkpoint, operation: 'guarded_playlist_sync', requestId: crypto.randomUUID() },
      checkpoint: authority.checkpoint,
      playlistId: 'p',
      expectedRevision: 0,
      overwriteFields: ['title' as const],
      artworkDelivery: 'best_effort' as const,
      coupled,
    }

    expect(await Effect.runPromise(sync({ ...command, playlistId: 'missing' }))).toEqual({
      status: 'source_link_missing',
    })
    expect(providerCalls).toBe(0)
    const applied = await Effect.runPromise(sync(command))
    expect(applied).toMatchObject({
      status: 'refresh',
      sourceKey: source.sourceKey,
      result: { status: 'applied', outcome: { revision: 1 } },
    })
    expect(await Effect.runPromise(sync(command))).toMatchObject({
      status: 'refresh',
      result: { status: 'replayed' },
    })
    expect(providerCalls).toBe(1)

    let fetchedUrl = ''

    const artworkLayer = MusicImportArtworkLayer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Database, db),
          Layer.succeed(ConfigService, createConfig()),
          Layer.succeed(S3Service, makeTestS3Service()),
          Layer.succeed(MusicCoverImageFetcher, async (input) => {
            fetchedUrl = input instanceof Request ? input.url : input.toString()

            return new Response(new Uint8Array([1, 2, 3]), {
              headers: { 'content-type': 'image/jpeg' },
            })
          }),
          McpArtworkStoreLayer(d1),
        ),
      ),
    )

    const delivered = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(artworkLayer)

          return yield* Context.get(context, MusicImportArtwork).run(
            {
              key: command.key,
              normalizedInput: spotifyPlaylistSyncNormalizedInput(command, source.sourceKey),
              sourceKey: source.sourceKey,
              checkpoint: () =>
                authority.checkpoint([
                  'catalogue:write',
                  'catalogue:import',
                  'providers:read',
                  'playlists:write',
                ]),
              resolveSourceArtwork: makeSpotifyArtworkSource(provider),
            },
            true,
          )
        }),
      ),
    )

    expect(delivered).toMatchObject({ phase: 'delivered', associatedRevision: 2 })
    expect(fetchedUrl).toBe('https://i.scdn.co/image/new')
    expect(
      await d1
        .prepare(`SELECT count(*) AS n FROM music_playlist_tracks WHERE playlistId='p'`)
        .first(),
    ).toEqual({ n: 0 })
  } finally {
    await resource.dispose()
  }
}, 45_000)
