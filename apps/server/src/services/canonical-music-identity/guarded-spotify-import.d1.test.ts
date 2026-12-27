import { AuthSession } from '@gbfm/api/middleware/auth'
import { SpotifyTransportError } from '@planetaryescape/opensound'
import { sql } from 'drizzle-orm'
import { Context, Effect, Layer } from 'effect'
import { expect, test } from 'vitest'

import { Database, makeDatabaseClient } from '@/db/layer'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { makeSessionCommandAuthority } from '@/mcp/command-authority'
import { MusicImportArtwork, MusicImportArtworkLayer } from '@/mcp/music-import/artwork'
import { McpArtworkStoreLayer } from '@/mcp/operations/staged-store'
import { ConfigService, createConfig } from '@/services/config.service'
import { MusicLinkScraperService } from '@/services/music-link-scraper.service'
import { S3Service } from '@/services/s3.service'
import { createMigratedD1Database } from '@/test/migrate-d1'
import { makeTestS3Service } from '@/test/s3'

import { MusicCoverImageFetcher } from './artwork-delivery'
import { makeGuardedSpotifyImport, spotifyImportNormalizedInput } from './guarded-spotify-import'
import { CanonicalMusicIdentity, CanonicalMusicIdentityLayer } from './index'
import { makeSpotifySnapshotProvider } from './spotify-snapshot'

test('guarded import completes a source claim with a durable receipt and replays without provider work', async () => {
  const resource = await createMigratedD1Database()
  const d1 = resource.database
  const db = makeDatabaseClient(d1)

  try {
    await seedMusicLookups(db)
    await d1.batch([
      d1.prepare(`INSERT INTO user(id,name,email,created_at,updated_at,role,banned)
        VALUES ('admin','Admin','guarded-import@example.test',1,1,'admin',0)`),
      d1
        .prepare(`INSERT INTO session(id,token,user_id,expires_at,created_at,updated_at)
        VALUES ('s','guarded-import-session','admin',?,1,1)`)
        .bind(Date.now() + 3_600_000),
      d1.prepare(`INSERT INTO music_playlists(id,title,slug,createdAt,updatedAt)
        VALUES ('p','Playlist','playlist',1,1)`),
    ])

    const authority = await Effect.runPromise(
      makeSessionCommandAuthority.pipe(
        Effect.provideService(AuthSession, {
          user: { id: 'admin', name: 'Admin', email: 'guarded-import@example.test' },
          session: { id: 's', createdAt: new Date() },
        }),
        Effect.provideService(Database, db),
        Effect.provideService(ConfigService, createConfig()),
      ),
    )

    const checkpoint = await Effect.runPromise(
      authority.checkpoint(['catalogue:write', 'catalogue:import', 'providers:read']),
    )

    let calls = 0
    let failOnce = true

    const snapshots = makeSpotifySnapshotProvider(
      {
        getTrack: (id) => {
          if (id === 'retry123' && failOnce) {
            failOnce = false

            return Effect.fail(
              new SpotifyTransportError({
                cause: 'fixture',
                method: 'GET',
                url: 'https://api.spotify.com/v1/tracks/retry123',
              }),
            )
          }

          return Effect.sync(() => {
            calls++

            return {
              id,
              name: 'Imported track',
              external_urls: { spotify: `https://open.spotify.com/track/${id}` },
              album: { images: [{ url: 'https://i.scdn.co/image/test' }] },
              artists: [{ name: 'Artist' }],
            }
          })
        },
      },
      {
        getPlaylist: (id) =>
          Effect.succeed({
            id,
            name: 'Imported playlist',
            description: null,
            external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
            images: [{ url: 'https://i.scdn.co/image/test' }],
          }),
      },
    )

    const dependencies = Layer.mergeAll(
      Layer.succeed(Database, db),
      Layer.succeed(ConfigService, createConfig()),
      Layer.succeed(S3Service, makeTestS3Service()),
      Layer.succeed(
        MusicCoverImageFetcher,
        async () =>
          new Response(new Uint8Array([1, 2, 3]), {
            headers: { 'content-type': 'image/jpeg' },
          }),
      ),
      Layer.succeed(MusicLinkScraperService, {
        scrape: () => Effect.never,
        discoverCrossPlatformLinks: () => Effect.never,
      }),
    )

    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(
            CanonicalMusicIdentityLayer.pipe(Layer.provide(dependencies)),
          )

          const identity = Context.get(context, CanonicalMusicIdentity)
          const execute = makeGuardedSpotifyImport({ database: d1, identity, snapshots })

          const command = {
            key: {
              ...checkpoint,
              operation: 'guarded_spotify_import',
              requestId: crypto.randomUUID(),
            },
            checkpoint: authority.checkpoint,
            entityType: 'track' as const,
            sourceKey: 'spotify:track:import123',
            artworkDelivery: 'preserve' as const,
          }

          const first = yield* execute(command)
          expect(first.status).toBe('applied')
          const replay = yield* execute(command)
          expect(replay.status).toBe('replayed')
          expect(calls).toBe(1)

          const retryCommand = {
            ...command,
            key: { ...command.key, requestId: crypto.randomUUID() },
            sourceKey: 'spotify:track:retry123',
          }

          expect((yield* execute(retryCommand)).status).toBe('unavailable')
          expect((yield* execute(retryCommand)).status).toBe('applied')

          const reused = yield* execute({
            ...command,
            key: { ...command.key, requestId: crypto.randomUUID() },
          })

          expect(reused).toMatchObject({
            status: 'applied',
            outcome: { result: { created: false } },
          })
          expect(calls).toBe(2)
          expect((yield* execute({ ...command, sourceKey: 'spotify:track:other123' })).status).toBe(
            'conflict',
          )

          const row = yield* Effect.promise(() =>
            d1
              .prepare(`SELECT state, entity_type FROM music_source_identities WHERE source_key=?`)
              .bind('spotify:track:import123')
              .first(),
          )

          expect(row).toEqual({ state: 'resolved', entity_type: 'track' })

          const stagedCommand = {
            ...command,
            key: { ...command.key, requestId: crypto.randomUUID() },
            sourceKey: 'spotify:track:artwork123',
            artworkDelivery: 'best_effort' as const,
          }

          const staged = yield* execute(stagedCommand)

          expect(staged).toMatchObject({
            status: 'applied',
            outcome: { result: { artwork: 'pending' } },
          })

          const artwork = yield* Effect.promise(() =>
            d1
              .prepare(`SELECT phase, catalogue_revision, artwork_policy FROM mcp_operation_artwork
              WHERE source_identity_key='spotify:track:artwork123'`)
              .first(),
          )

          expect(artwork).toEqual({
            phase: 'pending',
            catalogue_revision: 0,
            artwork_policy: 'best_effort',
          })

          const artworkContext = yield* Layer.build(
            MusicImportArtworkLayer.pipe(
              Layer.provide(Layer.merge(dependencies, McpArtworkStoreLayer(d1))),
            ),
          )

          const artworkService = Context.get(artworkContext, MusicImportArtwork)

          const delivered = yield* artworkService.run(
            {
              key: stagedCommand.key,
              normalizedInput: spotifyImportNormalizedInput(stagedCommand),
              sourceKey: stagedCommand.sourceKey,
              checkpoint: () =>
                authority.checkpoint(['catalogue:write', 'catalogue:import', 'providers:read']),
            },
            true,
          )

          expect(delivered).toMatchObject({ phase: 'delivered', associatedRevision: 1 })

          const playlistCommand = {
            ...command,
            key: { ...command.key, requestId: crypto.randomUUID() },
            entityType: 'playlist' as const,
            sourceKey: 'spotify:playlist:importlist1',
            artworkDelivery: 'required' as const,
          }

          expect((yield* execute(playlistCommand)).status).toBe('applied')

          const deliveredPlaylist = yield* artworkService.run(
            {
              key: playlistCommand.key,
              normalizedInput: spotifyImportNormalizedInput(playlistCommand),
              sourceKey: playlistCommand.sourceKey,
              checkpoint: () =>
                authority.checkpoint([
                  'catalogue:write',
                  'catalogue:import',
                  'providers:read',
                  'playlists:write',
                ]),
            },
            true,
          )

          expect(deliveredPlaylist).toMatchObject({ phase: 'delivered', associatedRevision: 1 })

          const stalePlaylistCommand = {
            ...playlistCommand,
            key: { ...playlistCommand.key, requestId: crypto.randomUUID() },
            sourceKey: 'spotify:playlist:staleplaylist',
          }

          expect((yield* execute(stalePlaylistCommand)).status).toBe('applied')
          yield* Effect.promise(() =>
            d1
              .prepare(`UPDATE music_playlists SET revision=revision+1
            WHERE id=(SELECT entity_id FROM music_source_identities
              WHERE source_key='spotify:playlist:staleplaylist')`)
              .run(),
          )

          const staleArtwork = yield* artworkService.run(
            {
              key: stalePlaylistCommand.key,
              normalizedInput: spotifyImportNormalizedInput(stalePlaylistCommand),
              sourceKey: stalePlaylistCommand.sourceKey,
              checkpoint: () =>
                authority.checkpoint([
                  'catalogue:write',
                  'catalogue:import',
                  'providers:read',
                  'playlists:write',
                ]),
            },
            true,
          )

          expect(staleArtwork).toMatchObject({ phase: 'failed', failureCode: 'stale_revision' })

          const coupled = {
            normalizedInput: { playlistId: 'p', item: 1 },
            authorize: async (current: typeof checkpoint) =>
              Boolean(
                await db.get(
                  sql`SELECT 1 FROM music_playlists WHERE id='p' AND (${current.liveGuard})`,
                ),
              ),
            build: ({
              ctx,
              fence,
              entityId,
            }: Parameters<NonNullable<Parameters<typeof execute>[0]['coupled']>['build']>[0]) => ({
              statements: [
                ctx.prepare(sql`UPDATE music_playlists SET description=${entityId}, revision=revision+1,
                last_operation_id=${ctx.attemptId} WHERE id='p' AND revision=0 AND (${fence})`),
              ],
              assertApplied: sql`EXISTS (SELECT 1 FROM music_playlists WHERE id='p' AND revision=1
                AND description=${entityId} AND last_operation_id=${ctx.attemptId})`,
              result: { position: 1 },
            }),
          }

          const next = {
            ...command,
            key: { ...command.key, requestId: crypto.randomUUID() },
            sourceKey: 'spotify:track:next123',
            coupled,
          }

          const imported = yield* execute(next)
          expect(imported.status).toBe('applied')
          expect(yield* execute(next)).toMatchObject({
            status: 'replayed',
            outcome: { result: { coupled: { position: 1 } } },
          })

          const failed = {
            ...next,
            key: { ...next.key, requestId: crypto.randomUUID() },
            sourceKey: 'spotify:track:failed123',
          }

          expect((yield* execute(failed)).status).toBe('conflict')

          const failedTrack = yield* Effect.promise(() =>
            d1
              .prepare(`SELECT COUNT(*) AS n FROM music_entity_links
            WHERE url='https://open.spotify.com/track/failed123'`)
              .first(),
          )

          expect(failedTrack).toEqual({ n: 0 })
          yield* Effect.promise(() => d1.prepare(`DELETE FROM session WHERE id='s'`).run())
          expect((yield* execute(command)).status).toBe('access_denied')
        }),
      ),
    )
  } finally {
    await resource.dispose()
  }
}, 45_000)
