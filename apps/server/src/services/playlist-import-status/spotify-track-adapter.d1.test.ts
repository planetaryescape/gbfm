import { eq, sql } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { musicPlaylistsTable, musicTracksTable } from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { playlistImportItemIntentsTable } from '@/db/playlist-import-status.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { prepareOperationStatement } from '@/mcp/operations/persistence'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { MusicIdentityProviderUnavailable } from '@/services/canonical-music-identity/errors'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { CanonicalMusicIdentityRepository } from '@/services/canonical-music-identity/repository'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { playlistImportWorkerAcceptanceStatements } from './acceptance'
import { playlistImportItemIntentPendingStatement } from './item-intents'
import { resolvePlaylistWorkerImportStatus } from './service'
import { makePlaylistSpotifyTrackItemExecutor } from './spotify-track-adapter'
import { resolvePlaylistWorkerAuthority } from './worker-authority'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

const acceptanceNow = 1_800_000_000_000

const trackId = '11111111-1111-4111-8111-111111111111'

const workerAttemptId = '70000000-0000-4000-8000-000000000001'

const childRequestId = '50000000-0000-4000-8000-000000000001'

const trackUrl = 'https://open.spotify.com/track/track123'

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `70000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const acceptedIntent = {
  mode: 'import',
  sourceKey: 'spotify:playlist:canonicalbuilder',
  targetPlaylistId: 'p',
  targetRevision: 0,
  itemLimit: 100,
  pageLimit: 50,
  overwritePolicy: 'preserve',
  initialCursorOffset: 0,
} as const

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await seedMusicLookups(db)
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db
    .update(session)
    .set({ expiresAt: new Date('2100-01-01T00:00:00.000Z') })
    .where(eq(session.id, 'owner-session'))
  await db.insert(musicPlaylistsTable).values({ id: 'p', title: 'P', slug: 'p' })
  await db.insert(musicTracksTable).values({ id: trackId, title: 'Track before', slug: 'track' })
  const trackSource = await Effect.runPromise(parseMusicSource(trackUrl, 'track'))
  const repository = new CanonicalMusicIdentityRepository(db)
  await Effect.runPromise(repository.claim(trackSource, 'owner', new Date(), 3_600_000))
  await fixture.database
    .prepare(`UPDATE music_source_identities SET state='resolved', owner_token=NULL,
      lease_expires_at=NULL, entity_type='track', entity_id=?, resolved_at=1
      WHERE source_key=?`)
    .bind(trackId, trackSource.sourceKey)
    .run()
  await db.update(oauthResource).set({ allowedScopes: JSON.stringify([...scopes]) })
  const clientId = await fixture.register(scopeString)

  const token = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await fixture.exchange(clientId, await fixture.authorize(clientId, 'owner', scopeString))
    ).json(),
  ).access_token

  const principal = await Effect.runPromise(fixture.service.verify(token))

  if (!principal.grantId || principal.sessionId !== 'owner-session')
    throw new Error('Missing OAuth fixture grant or session binding')

  const grantId = principal.grantId

  const authority = await Effect.runPromise(
    makeOAuthCommandAuthority(token, principal).pipe(
      Effect.provideService(Database, db),
      Effect.provideService(EditorialOAuth, fixture.service),
      Effect.provideService(ConfigService, fixture.config),
    ),
  )

  const checked = await Effect.runPromise(
    authority.checkpoint([
      'catalogue:write',
      'catalogue:import',
      'providers:read',
      'playlists:write',
    ]),
  )

  const store = createMcpOperationStore(fixture.database)

  const execute = await store.execute({
    key: {
      actorId: checked.actorId,
      clientId: checked.clientId,
      resource: checked.resource,
      operation: 'import_playlist_from_url',
      requestId: nextRequestId(),
    },
    normalizedInput: { playlistId: 'p', expectedRevision: 0 },
    now: acceptanceNow,
    authorize: async () =>
      Result.isSuccess(
        await Effect.runPromise(
          authority
            .checkpoint([
              'catalogue:write',
              'catalogue:import',
              'providers:read',
              'playlists:write',
            ])
            .pipe(Effect.result),
        ),
      ),
    build: (ctx) => {
      const statements = playlistImportWorkerAcceptanceStatements({
        ctx,
        authority: checked,
        worker: {
          grantId,
          scopes: principal.scopes,
          sessionId: principal.sessionId,
        },
        intent: acceptedIntent,
      })

      const applied = sql`(${ctx.fence}) AND (${checked.liveGuard})
        AND EXISTS (SELECT 1 FROM playlist_import_statuses
          WHERE operation_id=${ctx.operationId} AND last_attempt_id=${ctx.attemptId})
        AND EXISTS (SELECT 1 FROM playlist_worker_authorities
          WHERE operation_id=${ctx.operationId} AND grant_id=${grantId})
        AND EXISTS (SELECT 1 FROM playlist_import_accepted_intents
          WHERE operation_id=${ctx.operationId} AND source_key=${acceptedIntent.sourceKey})`

      return {
        statements,
        assertApplied: applied,
        outcome: {
          result: { status: 'accepted' },
          revision: 0,
          access: { operationId: ctx.operationId },
        },
      }
    },
  })

  if (execute.status !== 'applied') throw new Error(`Acceptance failed: ${execute.status}`)

  const operationId = execute.operationId

  const status = await Effect.runPromise(
    resolvePlaylistWorkerImportStatus({ operationId }).pipe(Effect.provideService(Database, db)),
  )

  const workerAuthority = await Effect.runPromise(
    resolvePlaylistWorkerAuthority({ operationId }).pipe(Effect.provideService(Database, db)),
  )

  const initial = await Effect.runPromise(status.read({ operationId }))

  if (!initial.attemptId) throw new Error('Missing importing attempt')

  const progressed = await Effect.runPromise(
    status.recordImportProgress({
      operationId,
      expectedRevision: initial.revision,
      attemptId: initial.attemptId,
      generation: initial.generation,
      phase: 'importing',
      processed: 1,
      failed: 0,
      total: 1,
    }),
  )

  const queued = await Effect.runPromise(
    status.enqueueEnrichment({
      operationId,
      expectedRevision: progressed.revision,
      attemptId: initial.attemptId,
      generation: initial.generation,
      phase: 'importing',
      playlistId: 'p',
      playlistRevision: 0,
    }),
  )

  const claimed = await Effect.runPromise(
    status.acquireEnrichment({
      operationId,
      expectedRevision: queued.revision,
      attemptId: workerAttemptId,
    }),
  )

  await Effect.runPromise(
    status.recordEnrichmentProgress({
      operationId,
      expectedRevision: claimed.revision,
      attemptId: workerAttemptId,
      generation: claimed.generation,
      phase: 'enriching',
      processed: 0,
      failed: 0,
      total: 1,
      cursorPosition: null,
      cursorTrackId: null,
    }),
  )

  const worker = {
    attemptId: workerAttemptId,
    generation: claimed.generation,
    phase: 'enriching' as const,
  }

  const titleFields: Array<'title'> = ['title']

  const item = {
    itemIndex: 0,
    intentHash: 'e'.repeat(64),
    childRequestId,
    sourceKey: trackSource.sourceKey,
    mode: 'refresh' as const,
    targetEntityId: trackId,
    targetRevision: 0,
    overwriteFields: titleFields,
  }

  const pending = playlistImportItemIntentPendingStatement({
    prepare: (statement) => prepareOperationStatement(fixture.database, statement),
    authority: workerAuthority,
    worker,
    item,
  })

  await fixture.database.batch([pending])

  return {
    fixture,
    db,
    clientId,
    operationId,
    status,
    authority: workerAuthority,
    worker,
    item,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

const trackProvider = (onPrepare?: () => Promise<void>) => ({
  prepareSnapshot: () =>
    Effect.tryPromise({
      try: async () => {
        if (onPrepare) await onPrepare()

        return { entityType: 'track' as const, sourceUrl: trackUrl, title: 'Track after' }
      },
      catch: () =>
        new MusicIdentityProviderUnavailable({
          provider: 'spotify',
          message: 'disposable provider failure',
        }),
    }),
})

test('coupled Spotify track adapter commits canonical, item, membership, progress and cursor with child fence', async () => {
  await using f = await setup()
  let calls = 0

  const executor = makePlaylistSpotifyTrackItemExecutor({
    database: f.fixture.database,
    now: Date.now,
    provider: {
      prepareSnapshot: () => {
        calls += 1

        return trackProvider().prepareSnapshot()
      },
    },
  })

  const result = await Effect.runPromise(executor({ operationId: f.operationId, itemIndex: 0 }))
  expect(result.status).toBe('applied')
  expect(result).toMatchObject({
    outcome: {
      result: {
        coupled: {
          itemIndex: 0,
          entityId: trackId,
          processed: 1,
          cursorPosition: 0,
          playlistRevision: 1,
        },
      },
    },
  })
  expect(calls).toBe(1)
  expect(
    await f.fixture.database
      .prepare('SELECT title, revision FROM music_tracks WHERE id=?')
      .bind(trackId)
      .first(),
  ).toEqual({ title: 'Track after', revision: 1 })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    {
      operationId: f.operationId,
      itemIndex: 0,
      state: 'completed',
      entityId: trackId,
      childAttemptId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    },
  ])
  const [item] = await f.db.select().from(playlistImportItemIntentsTable)

  const [playlist] = await f.fixture.database
    .prepare('SELECT revision, last_operation_id AS marker FROM music_playlists WHERE id=?')
    .bind('p')
    .all<{ revision: number; marker: string }>()
    .then((result) => result.results)

  expect(playlist).toEqual({ revision: 1, marker: item?.childAttemptId })
  expect(
    await f.fixture.database
      .prepare(`SELECT playlistId, trackId, position FROM music_playlist_tracks
        WHERE playlistId='p' AND trackId=?`)
      .bind(trackId)
      .first(),
  ).toEqual({ playlistId: 'p', trackId, position: 0 })
  expect(await Effect.runPromise(f.status.read({ operationId: f.operationId }))).toMatchObject({
    phase: 'enriching',
    revision: 5,
    enrichmentProcessed: 1,
    cursorPosition: 0,
    cursorTrackId: trackId,
    playlistRevision: 1,
  })

  const statusRows = await f.fixture.database
    .prepare(`SELECT last_attempt_id AS marker, revision FROM playlist_import_statuses
      WHERE operation_id=?`)
    .bind(f.operationId)
    .all<{ marker: string; revision: number }>()

  expect(statusRows.results).toEqual([{ marker: item?.childAttemptId, revision: 5 }])

  const receipts = await f.fixture.database
    .prepare('SELECT COUNT(*) AS count FROM mcp_operations')
    .first<{ count: number }>()

  expect(receipts?.count).toBe(2)

  const replay = await Effect.runPromise(executor({ operationId: f.operationId, itemIndex: 0 }))
  expect(replay.status).toBe('replayed')
  expect(calls).toBe(1)
  expect(
    await f.fixture.database
      .prepare('SELECT title, revision FROM music_tracks WHERE id=?')
      .bind(trackId)
      .first(),
  ).toEqual({ title: 'Track after', revision: 1 })
}, 20_000)

test('coupled refresh rolls back canonical, item, membership, progress and cursor when a child assignment fails', async () => {
  await using f = await setup()

  const executor = makePlaylistSpotifyTrackItemExecutor({
    database: f.fixture.database,
    now: Date.now,
    provider: trackProvider(async () => {
      await f.fixture.database
        .prepare(`UPDATE music_playlists SET revision=revision+1 WHERE id='p'`)
        .run()
    }),
  })

  const result = await Effect.runPromise(executor({ operationId: f.operationId, itemIndex: 0 }))
  expect(result.status).toBe('conflict')
  expect(
    await f.fixture.database
      .prepare('SELECT title, revision FROM music_tracks WHERE id=?')
      .bind(trackId)
      .first(),
  ).toEqual({ title: 'Track before', revision: 0 })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { state: 'pending', entityId: null, childAttemptId: null },
  ])
  expect(await Effect.runPromise(f.status.read({ operationId: f.operationId }))).toMatchObject({
    phase: 'enriching',
    revision: 4,
    enrichmentProcessed: 0,
    cursorPosition: null,
    cursorTrackId: null,
    playlistRevision: 0,
  })
  expect(
    await f.fixture.database
      .prepare(`SELECT COUNT(*) AS count FROM music_playlist_tracks WHERE playlistId='p'`)
      .first<{ count: number }>(),
  ).toEqual({ count: 0 })
}, 20_000)

test('expired worker lease rolls back every coupled DML and revoked authority creates no child receipt', async () => {
  await using f = await setup()
  await f.fixture.database
    .prepare('UPDATE playlist_import_statuses SET lease_until=0 WHERE operation_id=?')
    .bind(f.operationId)
    .run()
  let calls = 0

  const stale = makePlaylistSpotifyTrackItemExecutor({
    database: f.fixture.database,
    now: Date.now,
    provider: {
      prepareSnapshot: () => {
        calls += 1

        return trackProvider().prepareSnapshot()
      },
    },
  })

  const rolledBack = await Effect.runPromise(stale({ operationId: f.operationId, itemIndex: 0 }))

  expect(rolledBack.status).toBe('conflict')
  expect(
    await f.fixture.database
      .prepare('SELECT title, revision FROM music_tracks WHERE id=?')
      .bind(trackId)
      .first(),
  ).toEqual({ title: 'Track before', revision: 0 })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { state: 'pending', childAttemptId: null },
  ])

  await f.fixture.database
    .prepare('UPDATE playlist_import_statuses SET lease_until=? WHERE operation_id=?')
    .bind(Date.now() + 120_000, f.operationId)
    .run()
  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))
  calls = 0

  const revoked = makePlaylistSpotifyTrackItemExecutor({
    database: f.fixture.database,
    now: Date.now,
    provider: {
      prepareSnapshot: () => {
        calls += 1

        return trackProvider().prepareSnapshot()
      },
    },
  })

  const denied = await Effect.runPromise(
    revoked({ operationId: f.operationId, itemIndex: 0 }).pipe(Effect.result),
  )

  expect(Result.isFailure(denied) && denied.failure.code).toBe('access_denied')
  expect(calls).toBe(0)
  expect(
    await f.fixture.database.prepare('SELECT COUNT(*) AS count FROM mcp_operations').first<{
      count: number
    }>(),
  ).toEqual({ count: 1 })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { state: 'pending', childAttemptId: null },
  ])
}, 20_000)
