import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { eq } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database, makeDatabaseClient } from '@/db/layer'
import {
  musicEntityLinksTable,
  musicPlaylistsTable,
  musicSourceIdentitiesTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import {
  playlistImportAcceptedIntentsTable,
  playlistImportStatusesTable,
  playlistWorkerAuthoritiesTable,
} from '@/db/playlist-import-status.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { McpActor } from '@/mcp/authorization'
import { CommandAuthority, makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { createMcpOperationStore, McpOperationStore } from '@/mcp/operations/store'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import {
  type PlaylistEnrichmentJob,
  PlaylistEnrichmentQueue,
} from '@/services/playlist-enrichment-queue'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import type { ImportPlaylistFromUrl, SyncPlaylistLinks } from './contracts'
import { admitPlaylistImportFromUrlEffect, admitSyncPlaylistLinksEffect } from './provider'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `90000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const normalizedSql = (query: string) => query.replace(/\s+/g, ' ').trim().toLowerCase()

const failingStatement = (): D1PreparedStatement => {
  const fault = () => Promise.reject(new Error('Injected D1 fault'))

  const statement: D1PreparedStatement = {
    bind: () => statement,
    first: fault,
    run: fault,
    all: fault,
    raw: fault,
  }

  return statement
}

const faultyDatabase = (
  database: D1Database,
  predicate: (statement: string) => boolean,
): D1Database => ({
  prepare: (query) => {
    const statement = database.prepare(query)

    return predicate(normalizedSql(query)) ? failingStatement() : statement
  },
  batch: (statements) => database.batch(statements),
  exec: (query) => database.exec(query),
  dump: () => database.dump(),
  withSession: (constraint) => database.withSession(constraint),
})

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db
    .update(session)
    .set({ expiresAt: new Date('2100-01-01T00:00:00.000Z') })
    .where(eq(session.id, 'owner-session'))
  await seedMusicLookups(db)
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

  const authority = await Effect.runPromise(
    makeOAuthCommandAuthority(token, principal).pipe(
      Effect.provideService(Database, db),
      Effect.provideService(EditorialOAuth, fixture.service),
      Effect.provideService(ConfigService, fixture.config),
    ),
  )

  const store = createMcpOperationStore(fixture.database)
  const sent: Array<PlaylistEnrichmentJob> = []

  const queue = {
    enqueue: (job: PlaylistEnrichmentJob) =>
      Effect.sync(() => {
        sent.push(job)
      }),
  }

  const importPlaylist = (input: typeof ImportPlaylistFromUrl.Type) =>
    Effect.runPromise(
      admitPlaylistImportFromUrlEffect(input).pipe(
        Effect.provideService(Database, db),
        Effect.provideService(McpOperationStore, store),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpActor, principal),
        Effect.provideService(PlaylistEnrichmentQueue, queue),
      ),
    )

  const syncPlaylist = (input: typeof SyncPlaylistLinks.Type) =>
    Effect.runPromise(
      admitSyncPlaylistLinksEffect(input).pipe(
        Effect.provideService(Database, db),
        Effect.provideService(McpOperationStore, store),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpActor, principal),
        Effect.provideService(PlaylistEnrichmentQueue, queue),
      ),
    )

  const syncPlaylistResult = (input: typeof SyncPlaylistLinks.Type) =>
    Effect.runPromise(
      Effect.result(
        admitSyncPlaylistLinksEffect(input).pipe(
          Effect.provideService(Database, db),
          Effect.provideService(McpOperationStore, store),
          Effect.provideService(CommandAuthority, authority),
          Effect.provideService(McpActor, principal),
          Effect.provideService(PlaylistEnrichmentQueue, queue),
        ),
      ),
    )

  const importPlaylistWithDatabase = (
    input: typeof ImportPlaylistFromUrl.Type,
    database: D1Database,
  ) =>
    Effect.runPromise(
      Effect.result(
        admitPlaylistImportFromUrlEffect(input).pipe(
          Effect.provideService(Database, makeDatabaseClient(database)),
          Effect.provideService(McpOperationStore, store),
          Effect.provideService(CommandAuthority, authority),
          Effect.provideService(McpActor, principal),
          Effect.provideService(PlaylistEnrichmentQueue, queue),
        ),
      ),
    )

  return {
    fixture,
    db,
    clientId,
    principal,
    authority,
    sent,
    importPlaylist,
    importPlaylistWithDatabase,
    syncPlaylist,
    syncPlaylistResult,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('MCP import admission persists intent/authority/status before queue and replays identically', async () => {
  await using f = await setup()
  const requestId = nextRequestId()

  const input = {
    operation: 'import_playlist_from_url' as const,
    requestId,
    url: 'https://open.spotify.com/playlist/Persist123?si=tracking',
    itemLimit: 25,
  }

  const accepted = await f.importPlaylist(input)

  expect(accepted).toMatchObject({
    status: 'accepted',
    replayed: false,
    mode: 'import',
    sourceKey: 'spotify:playlist:Persist123',
    playlistId: null,
    playlistRevision: null,
  })
  expect(accepted.operationId).toMatch(/^[a-f0-9]{64}$/)
  expect(f.sent).toEqual([
    expect.objectContaining({
      reason: 'after_import',
      operationId: accepted.operationId,
    }),
  ])
  expect(f.sent[0]?.playlistId).toBeUndefined()

  expect(await f.db.select().from(playlistImportStatusesTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      actorId: 'owner',
      clientId: f.clientId,
      phase: 'importing',
      playlistId: null,
      playlistRevision: null,
      dispatchState: 'none',
    },
  ])
  expect(await f.db.select().from(playlistWorkerAuthoritiesTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      actorId: 'owner',
      grantId: f.principal.grantId,
      sessionId: 'owner-session',
    },
  ])
  expect(await f.db.select().from(playlistImportAcceptedIntentsTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      mode: 'import',
      sourceKey: 'spotify:playlist:Persist123',
      targetPlaylistId: null,
      targetRevision: null,
      itemLimit: 25,
      pageLimit: 50,
      overwritePolicy: 'preserve',
      initialCursorOffset: 0,
    },
  ])

  const replay = await f.importPlaylist(input)
  expect(replay).toEqual({ ...accepted, replayed: true })
  expect(f.sent).toHaveLength(2)
  expect(f.sent[1]?.operationId).toBe(accepted.operationId)

  const changed = await f.importPlaylist({ ...input, itemLimit: 26 }).then(
    () => undefined,
    (error: { code: string }) => error.code,
  )

  expect(changed).toBe('conflict')
  expect(await f.db.select().from(playlistImportStatusesTable)).toHaveLength(1)
}, 20_000)

test('MCP sync admission pins exact source/target, replays without re-observing and fails closed before admission', async () => {
  await using f = await setup()
  const playlistId = 'sync-target'
  const playlistUrl = 'https://open.spotify.com/playlist/SyncTarget123'
  await f.db.insert(musicPlaylistsTable).values({
    id: playlistId,
    title: 'Sync target',
    slug: 'sync-target',
    revision: 3,
  })
  await f.db.insert(musicEntityLinksTable).values({
    entityType: 'playlist',
    entityId: playlistId,
    platform: 'spotify',
    url: playlistUrl,
    status: 'verified',
    metadata: { confidence: 'exact_source' },
  })
  await f.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: 'spotify:playlist:SyncTarget123',
    platform: 'spotify',
    sourceEntityType: 'playlist',
    externalId: 'SyncTarget123',
    canonicalUrl: playlistUrl,
    state: 'resolved',
    entityType: 'playlist',
    entityId: playlistId,
    resolvedAt: new Date(1000),
  })

  const requestId = nextRequestId()

  const input = {
    operation: 'sync_playlist_links' as const,
    requestId,
    playlistId,
    expectedRevision: 3,
  }

  const accepted = await f.syncPlaylist(input)

  expect(accepted).toMatchObject({
    status: 'accepted',
    replayed: false,
    mode: 'sync',
    sourceKey: 'spotify:playlist:SyncTarget123',
    playlistId,
    playlistRevision: 3,
  })
  expect(f.sent).toEqual([
    expect.objectContaining({
      playlistId,
      reason: 'manual',
      operationId: accepted.operationId,
    }),
  ])
  expect(await f.db.select().from(playlistImportAcceptedIntentsTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      mode: 'sync',
      sourceKey: 'spotify:playlist:SyncTarget123',
      targetPlaylistId: playlistId,
      targetRevision: 3,
      overwritePolicy: 'refresh_links',
    },
  ])
  expect(await f.db.select().from(playlistImportStatusesTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      phase: 'importing',
      playlistId,
      playlistRevision: 3,
    },
  ])

  await f.db.delete(musicEntityLinksTable).where(eq(musicEntityLinksTable.entityId, playlistId))
  const replay = await f.syncPlaylist(input)
  expect(replay).toEqual({ ...accepted, replayed: true })
  expect(f.sent).toHaveLength(2)

  const stale = await f.syncPlaylistResult({
    ...input,
    requestId: nextRequestId(),
    expectedRevision: 2,
  })

  expect(Result.isFailure(stale) ? stale.failure.code : undefined).toBe('conflict')
  expect(
    await f.db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, accepted.operationId)),
  ).toHaveLength(1)
}, 20_000)

test('MCP admission requires live verified grant/session binding and valid provider source', async () => {
  await using f = await setup()
  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))

  expect(
    await f
      .importPlaylist({
        operation: 'import_playlist_from_url',
        requestId: nextRequestId(),
        url: 'https://open.spotify.com/playlist/Denied123',
      })
      .then(
        () => 'accepted',
        (error: { code: string }) => error.code,
      ),
  ).toBe('access_denied')
  expect(
    await f
      .importPlaylist({
        operation: 'import_playlist_from_url',
        requestId: nextRequestId(),
        url: 'https://example.com/not-a-music-source',
      })
      .then(
        () => 'accepted',
        (error: { code: string }) => error.code,
      ),
  ).toBe('invalid_input')
}, 20_000)

test('MCP admission replay status lookup D1 fault returns unavailable with zero queue, provider or writes', async () => {
  await using f = await setup()

  const input = {
    operation: 'import_playlist_from_url' as const,
    requestId: nextRequestId(),
    url: 'https://open.spotify.com/playlist/ReplayFault123',
  }

  const accepted = await f.importPlaylist(input)
  expect(f.sent).toHaveLength(1)
  expect(accepted.status).toBe('accepted')

  const receiptCount = async () =>
    (
      await f.fixture.database
        .prepare('SELECT COUNT(*) AS count FROM mcp_operations')
        .first<{ count: number }>()
    )?.count ?? 0

  const receiptsBefore = await receiptCount()
  const statusesBefore = await f.db.select().from(playlistImportStatusesTable)
  const authoritiesBefore = await f.db.select().from(playlistWorkerAuthoritiesTable)
  const intentsBefore = await f.db.select().from(playlistImportAcceptedIntentsTable)

  const faulty = faultyDatabase(f.fixture.database, (statement) =>
    statement.includes('select phase from playlist_import_statuses'),
  )

  const replayed = await f.importPlaylistWithDatabase(input, faulty)

  expect(Result.isFailure(replayed) ? replayed.failure.code : undefined).toBe('unavailable')
  expect(f.sent).toHaveLength(1)
  expect(await receiptCount()).toBe(receiptsBefore)
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual(statusesBefore)
  expect(await f.db.select().from(playlistWorkerAuthoritiesTable)).toEqual(authoritiesBefore)
  expect(await f.db.select().from(playlistImportAcceptedIntentsTable)).toEqual(intentsBefore)
}, 20_000)
