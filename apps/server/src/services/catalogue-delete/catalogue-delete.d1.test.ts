import { AuthSession } from '@gbfm/api/middleware/auth'
import { eq, sql } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { makeSessionCommandAuthority } from '@/mcp/command-authority'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { CanonicalMusicIdentityRepository } from '@/services/canonical-music-identity/repository'
import { ConfigService } from '@/services/config.service'
import {
  MusicWriteError,
  type MusicWriteContext,
  MusicWriteStoredOutcome,
  MusicWriteStoreResult,
  type MusicWriteIntent,
} from '@/services/music-entity/write-intent'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'

import { observeCatalogueEntityForDelete } from './read'
import { deleteCatalogueEntity } from './service'

const deleteScopes = ['catalogue:read', 'catalogue:delete'] as const

const now = 1_800_000_000_000

const entityTypes = ['artist', 'album', 'track', 'label', 'playlist'] as const

const primaryIds = { artist: 'a1', album: 'alb1', track: 'tr1', label: 'lab1', playlist: 'pl1' }

const secondaryIds = { artist: 'a2', album: 'alb2', track: 'tr2', label: 'lab2', playlist: 'pl2' }

const dependencyTargets = {
  artist: { entityType: 'artist', entityId: 'a1' },
  album: { entityType: 'album', entityId: 'alb1' },
  track: { entityType: 'track', entityId: 'tr1' },
  label: { entityType: 'label', entityId: 'lab1' },
} as const

const seedGraph = async (
  database: Awaited<ReturnType<typeof createEditorialOAuthFixture>>['database'],
) => {
  await database.batch(
    [
      `INSERT INTO music_artists(id,name,slug,createdAt,updatedAt)
        VALUES ('a1','Artist One','a1',1,1),('a2','Artist Two','a2',1,1)`,
      `INSERT INTO music_albums(id,title,slug,artistNames,revision,createdAt,updatedAt)
        VALUES ('alb1','Album One','alb1','["Artist One","Artist Two"]',0,1,1),
          ('alb2','Album Two','alb2','["Artist Two"]',0,1,1)`,
      `INSERT INTO music_tracks(id,title,slug,artistNames,albumId,revision,createdAt,updatedAt)
        VALUES ('tr1','Track One','tr1','["Artist One","Artist Two"]','alb1',0,1,1),
          ('tr2','Track Two','tr2','["Artist Two"]','alb2',0,1,1)`,
      `INSERT INTO music_labels(id,name,slug,created_at,updated_at)
        VALUES ('lab1','Label One','lab1',1,1),('lab2','Label Two','lab2',1,1)`,
      `INSERT INTO music_playlists(id,title,slug,createdAt,updatedAt)
        VALUES ('pl1','Playlist One','pl1',1,1),('pl2','Playlist Two','pl2',1,1)`,
      `INSERT INTO music_album_artists(albumId,artistId,displayOrder)
        VALUES ('alb1','a1',0),('alb1','a2',1),('alb2','a2',0)`,
      `INSERT INTO music_track_artists(trackId,artistId,displayOrder)
        VALUES ('tr1','a1',0),('tr1','a2',1),('tr2','a2',0)`,
      `INSERT INTO music_label_artists(label_id,artist_id)
        VALUES ('lab1','a1'),('lab1','a2'),('lab2','a2')`,
      `INSERT INTO music_label_albums(label_id,album_id)
        VALUES ('lab1','alb1'),('lab1','alb2'),('lab2','alb2')`,
      `INSERT INTO music_playlist_tracks(playlistId,trackId,position,addedAt)
        VALUES ('pl1','tr1',0,1),('pl1','tr2',1,1),('pl2','tr2',0,1)`,
      `INSERT INTO music_label_creators(label_id,creator_id) VALUES ('lab1','owner')`,
      `INSERT INTO music_artist_aliases(id,artist_id,name,name_key,source_label,evidence_note,asserted_at,created_at)
        VALUES ('alias-a1','a1','One','one','Manual','Keep alias',1,1),
          ('alias-a2','a2','Two','two','Manual','Keep alias',1,1)`,
      `INSERT INTO labels(id,kind,name) VALUES ('genre1','genre','Jazz')`,
      `INSERT INTO entity_labels(entity_type,entity_id,position,label_id)
        VALUES ('artist','a1',0,'genre1'),('album','alb1',0,'genre1'),
          ('track','tr1',0,'genre1'),('musicLabel','lab1',0,'genre1'),
          ('artist','a2',0,'genre1'),('album','alb2',0,'genre1'),
          ('track','tr2',0,'genre1'),('musicLabel','lab2',0,'genre1')`,
      ...entityTypes.flatMap((type) => [
        `INSERT INTO music_entity_links(id,entity_type,entityId,platform,url,status,createdAt,updatedAt)
          VALUES ('link-${type}-1','${type}','${primaryIds[type]}','website','https://example.test/${type}/1','verified',1,1),
            ('link-${type}-2','${type}','${secondaryIds[type]}','website','https://example.test/${type}/2','verified',1,1)`,
      ]),
      `INSERT INTO music_source_identities(source_key,platform,source_entity_type,external_id,canonical_url,state,entity_type,entity_id,resolved_at,created_at,updated_at)
        VALUES
          ('spotify:artist:a1','spotify','artist','a1','https://open.spotify.com/artist/a1','resolved','artist','a1',1,1,1),
          ('spotify:artist:a2','spotify','artist','a2','https://open.spotify.com/artist/a2','resolved','artist','a2',1,1,1),
          ('spotify:album:alb1','spotify','album','alb1','https://open.spotify.com/album/alb1','resolved','album','alb1',1,1,1),
          ('spotify:album:alb2','spotify','album','alb2','https://open.spotify.com/album/alb2','resolved','album','alb2',1,1,1),
          ('spotify:track:tr1','spotify','track','tr1','https://open.spotify.com/track/tr1','resolved','track','tr1',1,1,1),
          ('spotify:track:tr2','spotify','track','tr2','https://open.spotify.com/track/tr2','resolved','track','tr2',1,1,1)`,
      `INSERT INTO music_source_identities(source_key,platform,source_entity_type,external_id,canonical_url,state,owner_token,lease_expires_at,created_at,updated_at)
        VALUES ('spotify:track:claim1','spotify','track','claim1','https://open.spotify.com/track/claim1','resolving','foreign-owner',${now + 600_000},1,1)`,
      `INSERT INTO music_source_aliases(normalized_url,source_key,first_seen_at,last_seen_at)
        VALUES
          ('https://open.spotify.com/artist/a1','spotify:artist:a1',1,1),
          ('https://open.spotify.com/artist/a2','spotify:artist:a2',1,1),
          ('https://open.spotify.com/album/alb1','spotify:album:alb1',1,1),
          ('https://open.spotify.com/album/alb2','spotify:album:alb2',1,1),
          ('https://open.spotify.com/track/tr1','spotify:track:tr1',1,1),
          ('https://open.spotify.com/track/tr2','spotify:track:tr2',1,1),
          ('https://open.spotify.com/track/claim1','spotify:track:claim1',1,1)`,
      `INSERT INTO music_recording_credits(id,track_id,album_id,artist_id,credited_name,credited_name_key,role,instrument_key,participant_key,display_order,source_label,evidence_note,asserted_at,created_at)
        VALUES
          ('credit-tr1','tr1',NULL,NULL,'Track Credit','track credit','producer','','name:track credit',0,'Manual','Keep fact',1,1),
          ('credit-tr2','tr2',NULL,NULL,'Track Two Credit','track two credit','producer','','name:track two credit',0,'Manual','Keep fact',1,1),
          ('credit-alb1',NULL,'alb1',NULL,'Album Credit','album credit','producer','','name:album credit',0,'Manual','Keep fact',1,1),
          ('credit-alb2',NULL,'alb2',NULL,'Album Two Credit','album two credit','producer','','name:album two credit',0,'Manual','Keep fact',1,1)`,
    ].map((statement) => database.prepare(statement)),
  )
}

const fixture = async () => {
  const f = await createEditorialOAuthFixture()
  await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await seedMusicLookups(f.db)
  await seedGraph(f.database)

  const authority = await Effect.runPromise(
    makeSessionCommandAuthority.pipe(
      Effect.provideService(AuthSession, {
        user: { id: 'owner', name: 'Owner', email: 'owner@example.com' },
        session: { id: 'owner-session', createdAt: new Date() },
      }),
      Effect.provideService(Database, f.db),
      Effect.provideService(ConfigService, f.config),
    ),
  )

  const store = createMcpOperationStore(f.database)

  const context: MusicWriteContext = {
    now,
    checkpoint: authority.checkpoint(deleteScopes).pipe(
      Effect.mapError(
        (error) =>
          new MusicWriteError({
            code: error.code === 'access_denied' ? 'access_denied' : 'unavailable',
            message: 'Catalogue delete authorization failed.',
          }),
      ),
    ),
    execute: async (input) =>
      Schema.decodeUnknownSync(MusicWriteStoreResult)(
        await store.execute({
          ...input,
          authorize: (outcome) =>
            input.authorize(
              outcome === undefined
                ? undefined
                : Schema.decodeUnknownSync(MusicWriteStoredOutcome)(outcome),
            ),
        }),
      ),
  }

  const run = (
    target: Parameters<typeof deleteCatalogueEntity>[0],
    intent: MusicWriteIntent,
    requestContext: MusicWriteContext = context,
  ) =>
    Effect.runPromise(
      deleteCatalogueEntity(target, { intent, context: requestContext, references: [] }).pipe(
        Effect.provideService(Database, f.db),
        Effect.result,
      ),
    )

  const observe = (target: Parameters<typeof observeCatalogueEntityForDelete>[0]) =>
    Effect.runPromise(
      observeCatalogueEntityForDelete(target).pipe(
        Effect.provideService(Database, f.db),
        Effect.result,
      ),
    )

  return { ...f, context, store, run, observe }
}

test.each(['artist', 'album', 'track', 'label'] as const)(
  'deletes %s atomically with dependent revision fanout, source cleanup, original replay and observed revision',
  async (entityType) => {
    await using f = await fixture()
    const targetId = primaryIds[entityType]
    const otherId = secondaryIds[entityType]
    const target = { entityType, entityId: targetId } as const
    const intent = { requestId: crypto.randomUUID(), expectedRevision: 0 }

    expect(await f.observe(target)).toMatchObject({
      success: { entityType, entityId: targetId, revision: 0, slug: targetId },
    })

    const applied = await f.run(target, intent)
    expect(applied).toMatchObject({
      success: {
        status: 'applied',
        outcome: {
          result: null,
          revision: null,
          access: { entityType, entityId: targetId, deleted: true },
        },
      },
    })

    const deleted = await f.observe(target)
    expect(deleted).toHaveProperty('failure.message', 'Catalogue entity not found.')

    const identityTable = {
      artist: 'music_artists',
      album: 'music_albums',
      track: 'music_tracks',
      label: 'music_labels',
    }[entityType]

    expect(
      await f.db.get(
        sql`SELECT 1 AS present FROM ${sql.identifier(identityTable)} WHERE id=${targetId}`,
      ),
    ).toBeUndefined()
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_entity_links WHERE entity_type=${entityType} AND entityId=${targetId}`,
      ),
    ).toEqual({ total: 0 })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM entity_labels WHERE entity_type=${entityType === 'label' ? 'musicLabel' : entityType} AND entity_id=${targetId}`,
      ),
    ).toEqual({ total: 0 })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_source_identities WHERE state='resolved' AND entity_type=${entityType} AND entity_id=${targetId}`,
      ),
    ).toEqual({ total: 0 })

    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_entity_links WHERE entityId=${otherId}`,
      ),
    ).toEqual({ total: 1 })
    expect(
      await f.db.get(
        sql`SELECT coalesce(sum(owner_token='foreign-owner'),0) AS claims FROM music_source_identities WHERE source_key='spotify:track:claim1'`,
      ),
    ).toEqual({ claims: 1 })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_source_aliases WHERE source_key='spotify:track:claim1'`,
      ),
    ).toEqual({ total: 1 })

    const expected = {
      artist: {
        album: { artistNames: '["Artist Two"]', revision: 1 },
        track: { artistNames: '["Artist Two"]', albumId: 'alb1', revision: 1 },
        artist: null,
        playlist: { revision: 0 },
        playlistTracks: [{ trackId: 'tr1' }, { trackId: 'tr2' }],
        albumCredits: 2,
        trackCredits: 2,
        artistAliases: 0,
        labelCreators: 1,
        labelArtists: 1,
      },
      album: {
        album: null,
        track: { artistNames: '["Artist One","Artist Two"]', albumId: null, revision: 1 },
        artist: { revision: 0 },
        playlist: { revision: 0 },
        playlistTracks: [{ trackId: 'tr1' }, { trackId: 'tr2' }],
        albumCredits: 1,
        trackCredits: 2,
        artistAliases: 1,
        labelCreators: 1,
        labelArtists: 2,
      },
      track: {
        album: { artistNames: '["Artist One","Artist Two"]', revision: 0 },
        track: null,
        artist: { revision: 0 },
        playlist: { revision: 1 },
        playlistTracks: [{ trackId: 'tr2' }],
        albumCredits: 2,
        trackCredits: 1,
        artistAliases: 1,
        labelCreators: 1,
        labelArtists: 2,
      },
      label: {
        album: { artistNames: '["Artist One","Artist Two"]', revision: 1 },
        track: { artistNames: '["Artist One","Artist Two"]', albumId: 'alb1', revision: 0 },
        artist: { revision: 1 },
        playlist: { revision: 0 },
        playlistTracks: [{ trackId: 'tr1' }, { trackId: 'tr2' }],
        albumCredits: 2,
        trackCredits: 2,
        artistAliases: 1,
        labelCreators: 0,
        labelArtists: 0,
      },
    }[entityType]

    expect(
      await f.db.get(sql`SELECT artistNames,revision FROM music_albums WHERE id='alb1'`),
    ).toEqual(expected.album ?? undefined)
    expect(
      await f.db.get(sql`SELECT artistNames,albumId,revision FROM music_tracks WHERE id='tr1'`),
    ).toEqual(expected.track ?? undefined)
    expect(await f.db.get(sql`SELECT revision FROM music_artists WHERE id='a1'`)).toEqual(
      expected.artist ?? undefined,
    )
    expect(await f.db.get(sql`SELECT revision FROM music_playlists WHERE id='pl1'`)).toEqual(
      expected.playlist,
    )
    expect(
      await f.db.all(
        sql`SELECT trackId FROM music_playlist_tracks WHERE playlistId='pl1' ORDER BY position`,
      ),
    ).toEqual(expected.playlistTracks)
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_recording_credits WHERE album_id IS NOT NULL`,
      ),
    ).toEqual({ total: expected.albumCredits })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_recording_credits WHERE track_id IS NOT NULL`,
      ),
    ).toEqual({ total: expected.trackCredits })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM music_artist_aliases WHERE artist_id='a1'`),
    ).toEqual({ total: expected.artistAliases })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM music_label_creators WHERE label_id='lab1'`),
    ).toEqual({ total: expected.labelCreators })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM music_label_artists WHERE label_id='lab1'`),
    ).toEqual({ total: expected.labelArtists })
    expect(
      await f.db.get(
        sql`SELECT revision,last_operation_id AS marker FROM music_tracks WHERE id='tr2'`,
      ),
    ).toEqual({ revision: 0, marker: null })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 1 })

    const replay = await f.run(target, intent, {
      ...f.context,
      execute: (input) =>
        f.context.execute({
          ...input,
          prepare: async () => {
            throw new Error('Replay must bypass preparation')
          },
        }),
    })

    expect(replay).toMatchObject({
      success: {
        status: 'replayed',
        outcome: {
          result: null,
          revision: null,
          access: { entityType, entityId: targetId, deleted: true },
        },
      },
    })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 1 })

    const changedIntent = await f.run(target, { ...intent, expectedRevision: 1 })
    expect(changedIntent).toMatchObject({ failure: { code: 'conflict' } })
    const freshKey = await f.run(target, { ...intent, requestId: crypto.randomUUID() })
    expect(freshKey).toMatchObject({ failure: { code: 'not_found' } })
  },
  20_000,
)

test('blocked dependencies return typed conflict, preserve every fact, and allow the same intent after unlinking', async () => {
  for (const scenario of ['artist', 'album', 'track', 'label'] as const) {
    await using f = await fixture()

    const target = dependencyTargets[scenario]

    const intent = { requestId: crypto.randomUUID(), expectedRevision: 0 }

    if (scenario === 'artist')
      await f.db.run(
        sql`INSERT INTO music_recording_credits
          (id,album_id,artist_id,credited_name,credited_name_key,role,instrument_key,participant_key,
            display_order,source_label,evidence_note,asserted_at,created_at)
          VALUES ('blocking-credit','alb1','a1','Artist One','artist one','producer','','artist:a1',0,'Manual','Blocked',1,1)`,
      )

    if (scenario === 'album' || scenario === 'track') {
      await f.db.run(
        sql`INSERT INTO posts(id,slug,content,createdAt,updatedAt)
          VALUES ('post','post','Keep authored content',1,1)`,
      )
      await f.db.run(
        sql`INSERT INTO post_music_references(post_id,position,album_id,track_id)
          VALUES ('post',0,${scenario === 'album' ? 'alb1' : null},${scenario === 'track' ? 'tr1' : null})`,
      )
    }

    if (scenario === 'label')
      await f.db.run(
        sql`INSERT INTO releases(id,title,slug,content,labelId,createdAt,updatedAt)
          VALUES ('release','Release','release','Keep release content','lab1',1,1)`,
      )

    const blocked = await f.run(target, intent)
    expect(blocked).toMatchObject({ failure: { code: 'conflict' } })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 0 })

    const table = {
      artist: 'music_artists',
      album: 'music_albums',
      track: 'music_tracks',
      label: 'music_labels',
    }[scenario]

    expect(
      await f.db.get(
        sql`SELECT revision,last_operation_id AS marker FROM ${sql.identifier(table)} WHERE id=${target.entityId}`,
      ),
    ).toEqual({ revision: 0, marker: null })

    const blockedFact = {
      artist: {
        query: sql`SELECT evidence_note AS value FROM music_recording_credits WHERE id='blocking-credit'`,
        value: 'Blocked',
      },
      album: {
        query: sql`SELECT content AS value FROM posts WHERE id='post'`,
        value: 'Keep authored content',
      },
      track: {
        query: sql`SELECT content AS value FROM posts WHERE id='post'`,
        value: 'Keep authored content',
      },
      label: {
        query: sql`SELECT content AS value FROM releases WHERE id='release'`,
        value: 'Keep release content',
      },
    }[scenario]

    expect(await f.db.get(blockedFact.query)).toEqual({ value: blockedFact.value })
    const hasPostBlocker = scenario === 'album' || scenario === 'track'
    expect(await f.db.get(sql`SELECT count(*) AS total FROM post_music_references`)).toEqual({
      total: Number(hasPostBlocker),
    })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM releases`)).toEqual({
      total: Number(scenario === 'label'),
    })

    const unlink = {
      artist: sql`DELETE FROM music_recording_credits WHERE id='blocking-credit'`,
      album: sql`DELETE FROM post_music_references WHERE post_id='post'`,
      track: sql`DELETE FROM post_music_references WHERE post_id='post'`,
      label: sql`DELETE FROM releases WHERE id='release'`,
    }[scenario]

    await f.db.run(unlink)

    expect(await f.run(target, intent)).toMatchObject({ success: { status: 'applied' } })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_recording_credits WHERE id IN ('credit-alb1','credit-tr1')`,
      ),
    ).toEqual({ total: 2 - Number(hasPostBlocker) })
  }
}, 30_000)

test('late revision changes, revoked authority and physical failures roll back deletion without partial receipts', async () => {
  {
    await using f = await fixture()
    const target = { entityType: 'artist', entityId: 'a1' } as const

    const race = await f.run(
      target,
      { requestId: crypto.randomUUID(), expectedRevision: 0 },
      {
        ...f.context,
        execute: (input) =>
          f.context.execute({
            ...input,
            prepare: async () => {
              const prepared = await input.prepare()
              await f.db.run(sql`UPDATE music_artists SET revision=1 WHERE id='a1'`)

              return prepared
            },
          }),
      },
    )

    expect(race).toMatchObject({ failure: { code: 'conflict' } })
    expect(
      await f.db.get(
        sql`SELECT revision,last_operation_id AS marker FROM music_artists WHERE id='a1'`,
      ),
    ).toEqual({ revision: 1, marker: null })
    expect(
      await f.db.get(sql`SELECT artistNames,revision FROM music_albums WHERE id='alb1'`),
    ).toEqual({ artistNames: '["Artist One","Artist Two"]', revision: 0 })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM music_entity_links WHERE entityId='a1'`),
    ).toEqual({ total: 1 })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_source_identities WHERE entity_id='a1'`,
      ),
    ).toEqual({ total: 1 })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 0 })
  }

  {
    await using f = await fixture()
    const target = { entityType: 'track', entityId: 'tr1' } as const

    const revoked = await f.run(
      target,
      { requestId: crypto.randomUUID(), expectedRevision: 0 },
      {
        ...f.context,
        execute: (input) =>
          f.context.execute({
            ...input,
            prepare: async () => {
              const prepared = await input.prepare()
              await f.db.run(sql`DELETE FROM session WHERE id='owner-session'`)

              return prepared
            },
          }),
      },
    )

    expect(revoked).toMatchObject({ failure: { code: 'conflict' } })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM music_tracks WHERE id='tr1'`)).toEqual({
      total: 1,
    })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM music_entity_links WHERE entityId='tr1'`),
    ).toEqual({ total: 1 })
    expect(await f.db.get(sql`SELECT revision FROM music_playlists WHERE id='pl1'`)).toEqual({
      revision: 0,
    })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 0 })
  }

  {
    await using f = await fixture()
    const target = { entityType: 'artist', entityId: 'a1' } as const
    const intent = { requestId: crypto.randomUUID(), expectedRevision: 0 }
    await f.db.run(
      sql`CREATE TRIGGER prevent_delete BEFORE DELETE ON music_artists
        BEGIN SELECT RAISE(ABORT,'injected delete failure'); END`,
    )
    const failed = await f.run(target, intent)
    expect(failed).toMatchObject({ failure: { code: 'unavailable' } })
    expect(
      await f.db.get(
        sql`SELECT revision,last_operation_id AS marker FROM music_artists WHERE id='a1'`,
      ),
    ).toEqual({ revision: 0, marker: null })
    expect(
      await f.db.get(sql`SELECT artistNames,revision FROM music_albums WHERE id='alb1'`),
    ).toEqual({ artistNames: '["Artist One","Artist Two"]', revision: 0 })
    expect(await f.db.get(sql`SELECT revision FROM music_labels WHERE id='lab1'`)).toEqual({
      revision: 0,
    })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM music_entity_links WHERE entityId='a1'`),
    ).toEqual({ total: 1 })
    expect(
      await f.db.get(sql`SELECT count(*) AS total FROM entity_labels WHERE entity_id='a1'`),
    ).toEqual({ total: 1 })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_source_identities WHERE entity_id='a1'`,
      ),
    ).toEqual({ total: 1 })
    expect(
      await f.db.get(
        sql`SELECT count(*) AS total FROM music_source_aliases WHERE source_key='spotify:artist:a1'`,
      ),
    ).toEqual({ total: 1 })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 0 })
    await f.db.run(sql`DROP TRIGGER prevent_delete`)
    expect(await f.run(target, intent)).toMatchObject({ success: { status: 'applied' } })
  }

  {
    await using f = await fixture()
    const target = { entityType: 'artist', entityId: 'a1' } as const
    await f.db.run(
      sql`CREATE TRIGGER steal_winner AFTER UPDATE OF last_operation_id ON music_artists
        WHEN NEW.id='a1' AND NEW.last_operation_id IS NOT NULL
        BEGIN UPDATE music_artists SET last_operation_id='00000000-0000-4000-8000-000000000000' WHERE id='a1'; END`,
    )
    const lost = await f.run(target, { requestId: crypto.randomUUID(), expectedRevision: 0 })
    expect(lost).toMatchObject({ failure: { code: 'conflict' } })
    expect(
      await f.db.get(
        sql`SELECT revision,last_operation_id AS marker FROM music_artists WHERE id='a1'`,
      ),
    ).toEqual({ revision: 0, marker: null })
    expect(
      await f.db.get(sql`SELECT artistNames,revision FROM music_albums WHERE id='alb1'`),
    ).toEqual({ artistNames: '["Artist One","Artist Two"]', revision: 0 })
    expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 0 })
  }
}, 30_000)

test('deletion replays receipts only under fresh live authority and denies downgraded admins', async () => {
  await using f = await fixture()
  const target = { entityType: 'album', entityId: 'alb1' } as const
  const intent = { requestId: crypto.randomUUID(), expectedRevision: 0 }
  const first = await f.run(target, intent)
  expect(first).toMatchObject({ success: { status: 'applied' } })

  await f.db.update(user).set({ role: 'editor' }).where(eq(user.id, 'owner'))
  expect(await f.run(target, intent)).toMatchObject({ failure: { code: 'access_denied' } })

  await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

  if (!Result.isSuccess(first)) throw new Error('Expected first delete success')
  expect(await f.run(target, intent)).toMatchObject({
    success: { status: 'replayed', outcome: first.success.outcome },
  })

  await f.db.run(sql`DELETE FROM session WHERE id='owner-session'`)
  expect(await f.run(target, intent)).toMatchObject({ failure: { code: 'access_denied' } })
})

test('canonical source writes race the same revision fence and deletion removes only resolved target sources', async () => {
  await using f = await fixture()

  const source = await Effect.runPromise(
    parseMusicSource('https://open.spotify.com/track/tr1', 'track'),
  )

  const repository = new CanonicalMusicIdentityRepository(f.db)
  const target = { entityType: 'track', entityId: 'tr1' } as const
  const intent = { requestId: crypto.randomUUID(), expectedRevision: 0 }

  const raced = await f.run(target, intent, {
    ...f.context,
    execute: (input) =>
      f.context.execute({
        ...input,
        prepare: async () => {
          const prepared = await input.prepare()

          const attached = await Effect.runPromise(
            repository.attachExistingLink({
              reference: target,
              source,
              link: {
                platform: 'spotify',
                url: source.canonicalUrl,
                scrapedAt: new Date(now),
              },
              now: new Date(now),
            }),
          )

          expect(attached).toMatchObject({ entityId: 'tr1', status: 'verified' })

          return prepared
        },
      }),
  })

  expect(raced).toMatchObject({ failure: { code: 'conflict' } })
  expect(await f.db.get(sql`SELECT revision FROM music_tracks WHERE id='tr1'`)).toEqual({
    revision: 1,
  })
  expect(
    await f.db.get(
      sql`SELECT count(*) AS total FROM music_entity_links WHERE entity_type='track' AND entityId='tr1' AND platform='spotify'`,
    ),
  ).toEqual({ total: 1 })
  expect(
    await f.db.get(
      sql`SELECT count(*) AS total FROM music_source_identities WHERE source_key='spotify:track:tr1' AND state='resolved' AND entity_id='tr1'`,
    ),
  ).toEqual({ total: 1 })
  expect(await f.db.get(sql`SELECT count(*) AS total FROM mcp_operations`)).toEqual({ total: 0 })

  const retried = await f.run(target, {
    ...intent,
    requestId: crypto.randomUUID(),
    expectedRevision: 1,
  })

  expect(retried).toMatchObject({ success: { status: 'applied' } })
  expect(
    await f.db.get(
      sql`SELECT count(*) AS total FROM music_source_identities WHERE source_key='spotify:track:tr1'`,
    ),
  ).toEqual({ total: 0 })
  expect(
    await f.db.get(
      sql`SELECT count(*) AS total FROM music_source_aliases WHERE source_key='spotify:track:tr1'`,
    ),
  ).toEqual({ total: 0 })
  expect(
    await f.db.get(
      sql`SELECT state,owner_token FROM music_source_identities WHERE source_key='spotify:track:claim1'`,
    ),
  ).toEqual({ state: 'resolving', owner_token: 'foreign-owner' })
  expect(
    await f.db.get(
      sql`SELECT count(*) AS total FROM music_source_aliases WHERE source_key='spotify:track:claim1'`,
    ),
  ).toEqual({ total: 1 })

  const afterDelete = await Effect.runPromise(
    repository.attachExistingLink({
      reference: target,
      source,
      link: { platform: 'spotify', url: source.canonicalUrl, scrapedAt: new Date(now) },
      now: new Date(now),
    }),
  )

  expect(afterDelete).toBeUndefined()
  expect(
    await f.db.get(
      sql`SELECT count(*) AS total FROM music_entity_links WHERE entity_type='track' AND entityId='tr1'`,
    ),
  ).toEqual({ total: 0 })
})
