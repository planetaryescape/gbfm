import { AuthSession } from '@gbfm/api/middleware/auth'
import { eq } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { mcpOperations } from '@/db/mcp-operation.schema'
import {
  musicEntityLinksTable,
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicSourceIdentitiesTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { playlistImportStatusesTable } from '@/db/playlist-import-status.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { ConfigService } from '@/services/config.service'
import { deletePlaylistEffect } from '@/services/music-entity/playlist.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

import { CommandAuthority, makeSessionCommandAuthority } from '../command-authority'
import { createMcpOperationStore, McpOperationStore } from '../operations/store'
import { DeletePlaylist, PlaylistDeleteResult, PlaylistImportStatusResult } from './contracts'
import { applyDeletePlaylistCommandEffect } from './delete'

const receiptCreatedAt = 8_000_000_000_000

const seededNow = 1_700_000_000_000

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `00000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const deleteCommand = (playlistId: string, expectedRevision: number) =>
  Schema.decodeUnknownSync(DeletePlaylist)({
    operation: 'delete_playlist',
    playlistId,
    expectedRevision,
    requestId: nextRequestId(),
  })

const seedReceipt = async (
  fixture: Awaited<ReturnType<typeof createEditorialOAuthFixture>>,
  input: {
    readonly id: string
    readonly clientId: string
  },
) => {
  await fixture.db.insert(mcpOperations).values({
    id: input.id,
    actorId: 'owner',
    clientId: input.clientId,
    inputHash: 'b'.repeat(64),
    attemptId: '12345678-1234-4234-8234-123456789012',
    state: 'complete',
    outcome: '{}',
    createdAt: receiptCreatedAt,
    expiresAt: receiptCreatedAt + 86_400_000,
  })
}

test('guarded delete retires status rows, cleans relations, replays and fences authority', async () => {
  await using fixture = await createEditorialOAuthFixture()
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await seedMusicLookups(fixture.db)
  await fixture.db.insert(musicPlaylistsTable).values([
    { id: 'playlist', title: 'Delete me', slug: 'delete-me', revision: 2 },
    { id: 'other', title: 'Keep me', slug: 'keep-me' },
  ])
  await fixture.db.insert(musicTracksTable).values([
    { id: 'track-a', title: 'A', slug: 'a' },
    { id: 'track-b', title: 'B', slug: 'b' },
  ])
  await fixture.db.insert(musicPlaylistTracksTable).values([
    { playlistId: 'playlist', trackId: 'track-a', position: 0 },
    { playlistId: 'other', trackId: 'track-b', position: 0 },
  ])
  await fixture.db.insert(musicEntityLinksTable).values([
    {
      entityType: 'playlist',
      entityId: 'playlist',
      platform: 'spotify',
      url: 'https://open.spotify.com/playlist/delete-me',
    },
    {
      entityType: 'playlist',
      entityId: 'other',
      platform: 'spotify',
      url: 'https://open.spotify.com/playlist/keep-me',
    },
  ])
  await fixture.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: 'source-delete',
    platform: 'spotify',
    sourceEntityType: 'playlist',
    externalId: 'delete-me',
    canonicalUrl: 'https://open.spotify.com/playlist/delete-me',
    state: 'resolved',
    entityType: 'playlist',
    entityId: 'playlist',
    resolvedAt: new Date(1000),
  })

  const now = seededNow
  const receiptOne = '1'.repeat(64)
  const receiptTwo = '2'.repeat(64)
  const receiptOther = '3'.repeat(64)
  await seedReceipt(fixture, { id: receiptOne, clientId: 'namespace-one' })
  await seedReceipt(fixture, { id: receiptTwo, clientId: 'namespace-two' })
  await seedReceipt(fixture, { id: receiptOther, clientId: 'namespace-one' })
  await fixture.db.insert(playlistImportStatusesTable).values([
    {
      operationId: receiptOne,
      actorId: 'owner',
      clientId: 'namespace-one',
      resource: 'https://resource.test/mcp',
      playlistId: 'playlist',
      playlistRevision: 2,
      phase: 'enriching',
      importedProcessed: 3,
      importFailed: 0,
      importedTotal: 3,
      enrichmentProcessed: 2,
      enrichmentFailed: 1,
      enrichmentTotal: 5,
      generation: 2,
      attemptId: '22345678-1234-4234-8234-123456789012',
      leaseUntil: now + 600_000,
      cursorPosition: 7,
      cursorTrackId: '32345678-1234-4234-8234-123456789012',
      dispatchState: 'sent',
      dispatchAttempts: 4,
      dispatchedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      operationId: receiptTwo,
      actorId: 'owner',
      clientId: 'namespace-two',
      resource: 'https://resource.test/mcp',
      playlistId: 'playlist',
      playlistRevision: 2,
      phase: 'enrichment_pending',
      dispatchState: 'pending',
      nextDispatchAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      operationId: receiptOther,
      actorId: 'owner',
      clientId: 'namespace-one',
      resource: 'https://resource.test/mcp',
      playlistId: 'other',
      playlistRevision: 0,
      phase: 'enrichment_pending',
      dispatchState: 'pending',
      nextDispatchAt: now,
      createdAt: now,
      updatedAt: now,
    },
  ])

  const authority = await Effect.runPromise(
    makeSessionCommandAuthority.pipe(
      Effect.provideService(AuthSession, {
        user: { id: 'owner', email: 'owner@example.com', name: 'Owner' },
        session: { id: 'owner-session', createdAt: new Date() },
      }),
      Effect.provideService(Database, fixture.db),
      Effect.provideService(ConfigService, fixture.config),
    ),
  )

  const store = createMcpOperationStore(fixture.db.$client)

  const run = (command: typeof DeletePlaylist.Type) =>
    Effect.runPromise(
      applyDeletePlaylistCommandEffect(command).pipe(
        Effect.provideService(Database, fixture.db),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpOperationStore, store),
      ),
    )

  const stale = deleteCommand('playlist', 1)
  await expect(run(stale)).rejects.toHaveProperty('code', 'conflict')
  expect(
    await fixture.db
      .select()
      .from(musicPlaylistsTable)
      .where(eq(musicPlaylistsTable.id, 'playlist')),
  ).toMatchObject([{ revision: 2, lastOperationId: null }])

  const command = deleteCommand('playlist', 2)
  const deleted = await run(command)
  expect(deleted).toMatchObject({
    playlistId: 'playlist',
    deleted: true,
    revision: 3,
    replayed: false,
  })
  expect(await fixture.db.select().from(musicPlaylistsTable)).toMatchObject([{ id: 'other' }])
  expect(
    await fixture.db
      .select()
      .from(musicPlaylistTracksTable)
      .where(eq(musicPlaylistTracksTable.playlistId, 'playlist')),
  ).toEqual([])
  expect(
    await fixture.db
      .select()
      .from(musicEntityLinksTable)
      .where(eq(musicEntityLinksTable.entityType, 'playlist')),
  ).toMatchObject([{ entityId: 'other' }])
  expect(
    await fixture.db
      .select()
      .from(musicSourceIdentitiesTable)
      .where(eq(musicSourceIdentitiesTable.entityType, 'playlist')),
  ).toEqual([])
  expect(
    await fixture.db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, receiptOne)),
  ).toMatchObject([
    {
      phase: 'retired',
      revision: 1,
      playlistId: null,
      playlistRevision: null,
      attemptId: null,
      leaseUntil: null,
      cursorPosition: null,
      cursorTrackId: null,
      dispatchState: 'none',
      nextDispatchAt: null,
      dispatchedAt: null,
      generation: 2,
      dispatchAttempts: 4,
      importedProcessed: 3,
      importedTotal: 3,
      enrichmentProcessed: 2,
      enrichmentFailed: 1,
      enrichmentTotal: 5,
    },
  ])
  expect(
    await fixture.db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, receiptTwo)),
  ).toMatchObject([{ phase: 'retired', playlistId: null, dispatchState: 'none' }])
  expect(
    await fixture.db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, receiptOther)),
  ).toMatchObject([{ phase: 'enrichment_pending', playlistId: 'other' }])

  expect(await run(command)).toEqual({ ...deleted, replayed: true })
  await expect(
    run(
      Schema.decodeUnknownSync(DeletePlaylist)({
        ...command,
        expectedRevision: 3,
      }),
    ),
  ).rejects.toHaveProperty('code', 'conflict')
  await expect(run(deleteCommand('playlist', 2))).rejects.toHaveProperty('code', 'not_found')

  await fixture.db.update(user).set({ role: 'editor' }).where(eq(user.id, 'owner'))
  await expect(run(command)).rejects.toHaveProperty('code', 'access_denied')
}, 15_000)

test('exhausted status revision rolls back the coupled delete batch', async () => {
  await using fixture = await createEditorialOAuthFixture()
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db
    .insert(musicPlaylistsTable)
    .values({ id: 'playlist', title: 'Rollback', slug: 'rollback' })
  const now = seededNow
  const receipt = '4'.repeat(64)
  await seedReceipt(fixture, { id: receipt, clientId: 'namespace' })
  await fixture.db.insert(playlistImportStatusesTable).values({
    operationId: receipt,
    actorId: 'owner',
    clientId: 'namespace',
    resource: 'https://resource.test/mcp',
    playlistId: 'playlist',
    playlistRevision: 0,
    phase: 'enrichment_pending',
    dispatchState: 'pending',
    nextDispatchAt: now,
    revision: Number.MAX_SAFE_INTEGER,
    createdAt: now,
    updatedAt: now,
  })

  const authority = await Effect.runPromise(
    makeSessionCommandAuthority.pipe(
      Effect.provideService(AuthSession, {
        user: { id: 'owner', email: 'owner@example.com', name: 'Owner' },
        session: { id: 'owner-session', createdAt: new Date() },
      }),
      Effect.provideService(Database, fixture.db),
      Effect.provideService(ConfigService, fixture.config),
    ),
  )

  const store = createMcpOperationStore(fixture.db.$client)

  await expect(
    Effect.runPromise(
      applyDeletePlaylistCommandEffect(deleteCommand('playlist', 0)).pipe(
        Effect.provideService(Database, fixture.db),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpOperationStore, store),
      ),
    ),
  ).rejects.toHaveProperty('code', 'unavailable')
  expect(await fixture.db.select().from(musicPlaylistsTable)).toMatchObject([
    { id: 'playlist', revision: 0, lastOperationId: null },
  ])
  expect(await fixture.db.select().from(playlistImportStatusesTable)).toMatchObject([
    {
      operationId: receipt,
      phase: 'enrichment_pending',
      revision: Number.MAX_SAFE_INTEGER,
      playlistId: 'playlist',
    },
  ])
  expect(await fixture.db.select().from(mcpOperations)).toHaveLength(1)
}, 15_000)

test('browser and service delete reuse shared cleanup and status retirement', async () => {
  await using fixture = await createEditorialOAuthFixture()
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await seedMusicLookups(fixture.db)
  await fixture.db.insert(musicPlaylistsTable).values([
    { id: 'http-delete', title: 'HTTP delete', slug: 'http-delete' },
    { id: 'service-delete', title: 'Service delete', slug: 'service-delete' },
  ])
  await fixture.db
    .insert(musicTracksTable)
    .values({ id: 'shared-track', title: 'Shared', slug: 'shared-track' })
  await fixture.db.insert(musicPlaylistTracksTable).values([
    { playlistId: 'http-delete', trackId: 'shared-track', position: 0 },
    { playlistId: 'service-delete', trackId: 'shared-track', position: 0 },
  ])
  await fixture.db.insert(musicEntityLinksTable).values([
    {
      entityType: 'playlist',
      entityId: 'http-delete',
      platform: 'spotify',
      url: 'https://open.spotify.com/playlist/http-delete',
    },
    {
      entityType: 'playlist',
      entityId: 'service-delete',
      platform: 'spotify',
      url: 'https://open.spotify.com/playlist/service-delete',
    },
  ])
  await fixture.db.insert(musicSourceIdentitiesTable).values([
    {
      sourceKey: 'source-http-delete',
      platform: 'spotify',
      sourceEntityType: 'playlist',
      externalId: 'http-delete',
      canonicalUrl: 'https://open.spotify.com/playlist/http-delete',
      state: 'resolved',
      entityType: 'playlist',
      entityId: 'http-delete',
      resolvedAt: new Date(1000),
    },
    {
      sourceKey: 'source-service-delete',
      platform: 'spotify',
      sourceEntityType: 'playlist',
      externalId: 'service-delete',
      canonicalUrl: 'https://open.spotify.com/playlist/service-delete',
      state: 'resolved',
      entityType: 'playlist',
      entityId: 'service-delete',
      resolvedAt: new Date(1000),
    },
  ])
  const httpReceipt = '7'.repeat(64)
  const serviceReceipt = '8'.repeat(64)
  await seedReceipt(fixture, { id: httpReceipt, clientId: 'http-namespace' })
  await seedReceipt(fixture, { id: serviceReceipt, clientId: 'service-namespace' })
  await fixture.db.insert(playlistImportStatusesTable).values([
    {
      operationId: httpReceipt,
      actorId: 'owner',
      clientId: 'http-namespace',
      resource: 'https://resource.test/mcp',
      playlistId: 'http-delete',
      playlistRevision: 0,
      phase: 'enrichment_pending',
      dispatchState: 'pending',
      nextDispatchAt: seededNow,
      createdAt: seededNow,
      updatedAt: seededNow,
    },
    {
      operationId: serviceReceipt,
      actorId: 'owner',
      clientId: 'service-namespace',
      resource: 'https://resource.test/mcp',
      playlistId: 'service-delete',
      playlistRevision: 0,
      phase: 'enrichment_pending',
      dispatchState: 'pending',
      nextDispatchAt: seededNow,
      createdAt: seededNow,
      updatedAt: seededNow,
    },
  ])

  const web = createTestWebHandler(
    fixture.db.$client,
    undefined,
    UnavailableObjectStoreClientLayer,
    undefined,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
  )

  try {
    const removed = await web.handler(
      new Request('https://editorial-test.localhost/api/music/playlists/http-delete', {
        method: 'DELETE',
        headers: { authorization: 'Bearer owner-session-token' },
      }),
    )

    expect(removed.status).toBe(204)

    const missing = await web.handler(
      new Request('https://editorial-test.localhost/api/music/playlists/http-delete', {
        method: 'DELETE',
        headers: { authorization: 'Bearer owner-session-token' },
      }),
    )

    expect(missing.status).toBe(404)
  } finally {
    await web.dispose()
  }

  await Effect.runPromise(
    deletePlaylistEffect('service-delete').pipe(Effect.provideService(Database, fixture.db)),
  )

  const missing = await Effect.runPromise(
    deletePlaylistEffect('service-delete').pipe(
      Effect.provideService(Database, fixture.db),
      Effect.flip,
    ),
  )

  expect(missing._tag).toBe('NotFoundError')
  expect(missing).toMatchObject({
    message: 'MusicPlaylist not found',
    resource: 'MusicPlaylist',
    id: 'service-delete',
  })
  expect(await fixture.db.select().from(musicPlaylistsTable)).toEqual([])
  expect(await fixture.db.select().from(musicPlaylistTracksTable)).toEqual([])
  expect(await fixture.db.select().from(musicEntityLinksTable)).toEqual([])
  expect(await fixture.db.select().from(musicSourceIdentitiesTable)).toEqual([])
  expect(await fixture.db.select().from(playlistImportStatusesTable)).toMatchObject([
    { operationId: httpReceipt, phase: 'retired', playlistId: null, dispatchState: 'none' },
    { operationId: serviceReceipt, phase: 'retired', playlistId: null, dispatchState: 'none' },
  ])
}, 20_000)

const Envelope = Schema.Struct({
  result: Schema.optionalKey(
    Schema.Struct({
      isError: Schema.optionalKey(Schema.Boolean),
      structuredContent: Schema.optionalKey(Schema.Unknown),
      tools: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))),
      content: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
        ),
      ),
    }),
  ),
  error: Schema.optionalKey(Schema.Unknown),
})

test('registered OAuth tools enforce delete/status scopes and status namespace cleanup', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

  const allowedScopes = [
    'catalogue:read',
    'catalogue:write',
    'catalogue:import',
    'playlists:write',
    'playlists:publish',
    'playlists:delete',
  ]

  await db
    .update(oauthResource)
    .set({ allowedScopes: JSON.stringify([...allowedScopes, 'offline_access']) })
  const client = await fixture.register([...allowedScopes, 'offline_access'].join(' '))

  const grant = async (scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(
          client,
          await fixture.authorize(client, 'owner', `${scope} offline_access`),
        )
      ).json(),
    ).access_token

  const writer = await grant('catalogue:read playlists:write')
  const publisher = await grant('catalogue:read playlists:write playlists:publish')
  const deleter = await grant('catalogue:read playlists:write playlists:delete')
  const statusReader = await grant('catalogue:write catalogue:import')

  const app = createTestWebHandler(
    db.$client,
    undefined,
    UnavailableObjectStoreClientLayer,
    undefined,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
  )

  try {
    const rpc = async (
      name: string,
      args: Schema.Json,
      token: Redacted.Redacted,
      method = 'tools/call',
    ) => {
      const response = await app.handler(
        new Request(fixture.config.mcp.resourceUrl, {
          method: 'POST',
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': method,
            'mcp-name': name,
            authorization: `Bearer ${Redacted.value(token)}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: {
              name,
              arguments: args,
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            },
          }),
        }),
      )

      const text = await response.text()
      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')

      const payload =
        text.startsWith('event:') || text.startsWith('data:')
          ? text
              .split('\n')
              .find((line) => line.startsWith('data:'))
              ?.slice(5)
          : text

      return Schema.decodeUnknownSync(Schema.fromJsonString(Envelope))(payload || '{}')
    }

    const result = (body: typeof Envelope.Type) => {
      expect(body.error).toBeUndefined()
      expect(body.result?.isError).not.toBe(true)

      return body.result?.structuredContent
    }

    const failure = (body: typeof Envelope.Type) => {
      expect(body.result?.isError).toBe(true)

      return Schema.decodeUnknownSync(
        Schema.fromJsonString(Schema.Struct({ code: Schema.String })),
      )(body.result?.content?.[0]?.text ?? '').code
    }

    const tools = async (token: Redacted.Redacted) =>
      (await rpc('', {}, token, 'tools/list')).result?.tools?.map(({ name }) => name) ?? []

    const writerTools = await tools(writer)
    const publisherTools = await tools(publisher)
    const deleterTools = await tools(deleter)
    const statusTools = await tools(statusReader)
    expect(writerTools).not.toContain('delete_playlist')
    expect(writerTools).not.toContain('get_playlist_import_status')
    expect(publisherTools).not.toContain('delete_playlist')
    expect(publisherTools).not.toContain('get_playlist_import_status')
    expect(publisherTools).not.toContain('add_playlist_track_from_url')
    expect(publisherTools).not.toContain('sync_playlist_links')
    expect(publisherTools).not.toContain('import_playlist')
    expect(deleterTools).toContain('delete_playlist')
    expect(deleterTools).not.toContain('publish_playlist')
    expect(deleterTools).not.toContain('unpublish_playlist')
    expect(deleterTools).not.toContain('get_playlist_import_status')
    expect(statusTools).toContain('get_playlist_import_status')
    expect(statusTools).not.toContain('delete_playlist')

    const created = Schema.decodeUnknownSync(
      Schema.Struct({ playlistId: Schema.String, revision: Schema.Int }),
    )(
      result(
        await rpc(
          'create_playlist',
          {
            operation: 'create_playlist',
            requestId: nextRequestId(),
            metadata: {
              title: 'Route delete',
              slug: 'route-delete',
              description: null,
              coverImageUrl: null,
            },
          },
          publisher,
        ),
      ),
    )

    await db.insert(musicTracksTable).values({ id: 'route-track', title: 'T', slug: 'route-track' })
    await db.insert(musicPlaylistTracksTable).values({
      playlistId: created.playlistId,
      trackId: 'route-track',
      position: 0,
    })

    const now = seededNow
    const ownReceipt = '5'.repeat(64)
    const foreignReceipt = '6'.repeat(64)
    await seedReceipt(fixture, { id: ownReceipt, clientId: client })
    await seedReceipt(fixture, { id: foreignReceipt, clientId: 'foreign-client' })
    await db.insert(playlistImportStatusesTable).values([
      {
        operationId: ownReceipt,
        actorId: 'owner',
        clientId: client,
        resource: fixture.config.mcp.resourceUrl,
        playlistId: created.playlistId,
        playlistRevision: created.revision,
        phase: 'enrichment_pending',
        importedProcessed: 1,
        importFailed: 0,
        importedTotal: 1,
        dispatchState: 'pending',
        nextDispatchAt: now,
        createdAt: now,
        updatedAt: now,
      },
      {
        operationId: foreignReceipt,
        actorId: 'owner',
        clientId: 'foreign-client',
        resource: fixture.config.mcp.resourceUrl,
        phase: 'failed',
        terminalAt: now,
        createdAt: now,
        updatedAt: now,
      },
    ])

    expect(
      failure(
        await rpc('get_playlist_import_status', { operationId: foreignReceipt }, statusReader),
      ),
    ).toBe('not_found')

    const statusBefore = Schema.decodeUnknownSync(PlaylistImportStatusResult)(
      result(await rpc('get_playlist_import_status', { operationId: ownReceipt }, statusReader)),
    )

    expect(statusBefore).toMatchObject({
      operationId: ownReceipt,
      phase: 'enrichment_pending',
      playlistId: created.playlistId,
    })

    const deleteInput = {
      operation: 'delete_playlist',
      playlistId: created.playlistId,
      expectedRevision: created.revision,
      requestId: nextRequestId(),
    }

    expect(failure(await rpc('delete_playlist', deleteInput, writer))).toBe('access_denied')
    expect(failure(await rpc('delete_playlist', deleteInput, publisher))).toBe('access_denied')
    expect(
      failure(await rpc('delete_playlist', { ...deleteInput, expectedRevision: 99 }, deleter)),
    ).toBe('conflict')
    expect(
      failure(await rpc('get_playlist_import_status', { operationId: ownReceipt }, writer)),
    ).toBe('access_denied')

    const deleted = Schema.decodeUnknownSync(PlaylistDeleteResult)(
      result(await rpc('delete_playlist', deleteInput, deleter)),
    )

    expect(deleted).toMatchObject({
      playlistId: created.playlistId,
      deleted: true,
      revision: created.revision + 1,
      replayed: false,
    })
    expect(
      Schema.decodeUnknownSync(PlaylistDeleteResult)(
        result(await rpc('delete_playlist', deleteInput, deleter)),
      ),
    ).toEqual({ ...deleted, replayed: true })
    expect(
      failure(
        await rpc('delete_playlist', { ...deleteInput, requestId: nextRequestId() }, deleter),
      ),
    ).toBe('not_found')
    expect(
      await db
        .select()
        .from(musicPlaylistTracksTable)
        .where(eq(musicPlaylistTracksTable.playlistId, created.playlistId)),
    ).toEqual([])

    const statusAfter = Schema.decodeUnknownSync(PlaylistImportStatusResult)(
      result(await rpc('get_playlist_import_status', { operationId: ownReceipt }, statusReader)),
    )

    expect(statusAfter).toMatchObject({
      operationId: ownReceipt,
      phase: 'retired',
      playlistId: null,
      playlistRevision: null,
      dispatchState: 'none',
      importedProcessed: 1,
      importedTotal: 1,
    })
  } finally {
    await app.dispose()
  }
}, 30_000)
