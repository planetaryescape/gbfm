import { AuthSession } from '@gbfm/api/middleware/auth'
import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { expect, test } from 'vitest'

import { Database, makeDatabaseClient } from '@/db/layer'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { makeSessionCommandAuthority } from '@/mcp/command-authority'
import { ConfigService, createConfig } from '@/services/config.service'
import { createMigratedD1Database } from '@/test/migrate-d1'

import { MusicIdentityProviderUnavailable } from './errors'
import { makeGuardedSpotifyRefresh } from './guarded-spotify-refresh'
import { parseMusicSource } from './music-source'
import { CanonicalMusicIdentityRepository } from './repository'
import { makeSpotifySnapshotProvider } from './spotify-snapshot'

test('guarded Spotify refresh replays the original receipt and rejects stale or changed intent', async () => {
  const resource = await createMigratedD1Database()
  const d1 = resource.database
  const db = makeDatabaseClient(d1)

  try {
    await seedMusicLookups(db)
    await d1.batch([
      d1.prepare(`INSERT INTO user(id,name,email,created_at,updated_at,role,banned)
        VALUES ('admin','Admin','guarded-refresh@example.test',1,1,'admin',0)`),
      d1
        .prepare(`INSERT INTO session(id,token,user_id,expires_at,created_at,updated_at)
        VALUES ('s','refresh-session','admin',?,1,1)`)
        .bind(Date.now() + 3_600_000),
      d1.prepare(`INSERT INTO music_playlists(id,title,description,slug,createdAt,updatedAt)
        VALUES ('p','Original','Keep','p',1,1)`),
    ])

    const authority = await Effect.runPromise(
      makeSessionCommandAuthority.pipe(
        Effect.provideService(AuthSession, {
          user: { id: 'admin', name: 'Admin', email: 'guarded-refresh@example.test' },
          session: { id: 's', createdAt: new Date() },
        }),
        Effect.provideService(Database, db),
        Effect.provideService(ConfigService, createConfig()),
      ),
    )

    const checkpoint = await Effect.runPromise(
      authority.checkpoint(['catalogue:write', 'providers:read']),
    )

    const url = 'https://open.spotify.com/playlist/canonicalbuilder'
    const source = await Effect.runPromise(parseMusicSource(url, 'playlist'))
    const repository = new CanonicalMusicIdentityRepository(db)
    await Effect.runPromise(repository.claim(source, 'owner', new Date(), 3_600_000))
    await d1
      .prepare(`UPDATE music_source_identities SET state='resolved', owner_token=NULL,
      lease_expires_at=NULL, entity_type='playlist', entity_id='p', resolved_at=1`)
      .run()
    let calls = 0

    const provider = makeSpotifySnapshotProvider(
      { getTrack: () => Effect.never },
      {
        getPlaylist: () =>
          Effect.sync(() => {
            calls++

            return {
              id: 'canonicalbuilder',
              name: 'Prepared',
              description: 'New description',
              external_urls: { spotify: url },
            }
          }),
      },
    )

    const refresh = makeGuardedSpotifyRefresh({ database: d1, provider, now: Date.now })

    const command = {
      key: { ...checkpoint, operation: 'guarded_spotify_refresh', requestId: crypto.randomUUID() },
      checkpoint: authority.checkpoint,
      target: {
        entityType: 'playlist' as const,
        entityId: 'p',
        expectedRevision: 0,
        overwriteFields: ['title' as const],
      },
      sourceUrl: url,
      mode: 'refresh' as const,
    }

    const first = await Effect.runPromise(refresh(command))
    expect(first.status).toBe('applied')
    expect(await Effect.runPromise(refresh(command))).toMatchObject({
      status: 'replayed',
      outcome: { revision: 1, result: { changed: true } },
    })
    expect(calls).toBe(1)
    expect(
      (
        await Effect.runPromise(
          refresh({
            ...command,
            target: { ...command.target, overwriteFields: ['description'] },
          }),
        )
      ).status,
    ).toBe('conflict')
    expect(
      (
        await Effect.runPromise(
          refresh({
            ...command,
            key: { ...command.key, requestId: crypto.randomUUID() },
          }),
        )
      ).status,
    ).toBe('conflict')
    expect(
      await d1
        .prepare('SELECT title, description, revision FROM music_playlists WHERE id=?')
        .bind('p')
        .first(),
    ).toEqual({ title: 'Prepared', description: 'Keep', revision: 1 })
    let interrupted = true

    const retrying = makeGuardedSpotifyRefresh({
      database: d1,
      now: Date.now,
      provider: {
        prepareSnapshot: (request) => {
          if (interrupted) {
            interrupted = false

            return Effect.fail(
              new MusicIdentityProviderUnavailable({
                provider: 'spotify',
                message: 'Interrupted before persistence.',
              }),
            )
          }

          return provider.prepareSnapshot(request)
        },
      },
    })

    const next = {
      ...command,
      key: { ...command.key, requestId: crypto.randomUUID() },
      target: { ...command.target, expectedRevision: 1, overwriteFields: ['description' as const] },
    }

    expect((await Effect.runPromise(retrying(next))).status).toBe('unavailable')
    expect((await Effect.runPromise(retrying(next))).status).toBe('applied')

    const racing = makeGuardedSpotifyRefresh({
      database: d1,
      now: Date.now,
      provider: {
        prepareSnapshot: (request) =>
          Effect.tryPromise({
            try: () =>
              d1
                .prepare(
                  `UPDATE music_playlists SET title='Concurrent', revision=revision+1 WHERE id='p'`,
                )
                .run(),
            catch: () =>
              new MusicIdentityProviderUnavailable({
                provider: 'spotify',
                message: 'Fixture failure.',
              }),
          }).pipe(Effect.andThen(provider.prepareSnapshot(request))),
      },
    })

    const race = {
      ...command,
      key: { ...command.key, requestId: crypto.randomUUID() },
      target: { ...command.target, expectedRevision: 2 },
    }

    expect((await Effect.runPromise(racing(race))).status).toBe('conflict')
    expect(
      await d1
        .prepare('SELECT title, description, revision FROM music_playlists WHERE id=?')
        .bind('p')
        .first(),
    ).toEqual({ title: 'Concurrent', description: 'New description', revision: 3 })

    await d1
      .prepare(`INSERT INTO music_tracks(id,title,slug,createdAt,updatedAt)
      VALUES ('t','Track before','track-before',1,1)`)
      .run()
    const trackUrl = 'https://open.spotify.com/track/track123'
    const trackSource = await Effect.runPromise(parseMusicSource(trackUrl, 'track'))
    await Effect.runPromise(repository.claim(trackSource, 'track-owner', new Date(), 3_600_000))
    await d1
      .prepare(`UPDATE music_source_identities SET state='resolved', owner_token=NULL,
      lease_expires_at=NULL, entity_type='track', entity_id='t', resolved_at=1
      WHERE source_key=?`)
      .bind(trackSource.sourceKey)
      .run()

    const itemRefresh = makeGuardedSpotifyRefresh({
      database: d1,
      now: Date.now,
      provider: {
        prepareSnapshot: () =>
          Effect.succeed({ entityType: 'track', sourceUrl: trackUrl, title: 'Track after' }),
      },
    })

    const item = {
      ...command,
      key: { ...command.key, requestId: crypto.randomUUID() },
      sourceUrl: trackUrl,
      target: {
        entityType: 'track' as const,
        entityId: 't',
        expectedRevision: 0,
        overwriteFields: ['title' as const],
      },
      coupled: {
        normalizedInput: { playlistId: 'p', expectedRevision: 3, nextPosition: 1 },
        authorize: async (current: typeof checkpoint) =>
          Boolean(
            await db.get(
              sql`SELECT 1 FROM music_playlists WHERE id='p' AND (${current.liveGuard})`,
            ),
          ),
        build: ({
          ctx,
          fence,
        }: Parameters<NonNullable<Parameters<typeof itemRefresh>[0]['coupled']>['build']>[0]) => ({
          statements: [
            ctx.prepare(sql`UPDATE music_playlists SET description='Progress 1',
            revision=revision+1,last_operation_id=${ctx.attemptId}
            WHERE id='p' AND revision=3 AND (${fence})`),
          ],
          assertApplied: sql`EXISTS (SELECT 1 FROM music_playlists WHERE id='p' AND revision=4 AND last_operation_id=${ctx.attemptId})`,
          result: { nextPosition: 1 },
        }),
      },
    }

    expect((await Effect.runPromise(itemRefresh(item))).status).toBe('applied')
    expect(await Effect.runPromise(itemRefresh(item))).toMatchObject({
      status: 'replayed',
      outcome: { result: { coupled: { nextPosition: 1 } } },
    })
    expect(
      await d1.prepare(`SELECT title, revision FROM music_tracks WHERE id='t'`).first(),
    ).toEqual({ title: 'Track after', revision: 1 })
    expect(
      await d1.prepare(`SELECT description, revision FROM music_playlists WHERE id='p'`).first(),
    ).toEqual({ description: 'Progress 1', revision: 4 })

    const failedItem = {
      ...item,
      key: { ...item.key, requestId: crypto.randomUUID() },
      target: { ...item.target, expectedRevision: 1 },
    }

    const failedRefresh = makeGuardedSpotifyRefresh({
      database: d1,
      now: Date.now,
      provider: {
        prepareSnapshot: () =>
          Effect.succeed({ entityType: 'track', sourceUrl: trackUrl, title: 'Must roll back' }),
      },
    })

    expect((await Effect.runPromise(failedRefresh(failedItem))).status).toBe('conflict')
    expect(
      await d1.prepare(`SELECT title, revision FROM music_tracks WHERE id='t'`).first(),
    ).toEqual({ title: 'Track after', revision: 1 })
    await d1.prepare(`DELETE FROM session WHERE id='s'`).run()
    expect((await Effect.runPromise(refresh(command))).status).toBe('access_denied')
  } finally {
    await resource.dispose()
  }
})
