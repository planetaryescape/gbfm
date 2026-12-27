import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { expect, test } from 'vitest'

import { createMigratedD1Database } from '@/test/migrate-d1'
import { seedMigrationUser } from '@/test/migration-user'

import { mcpOperations } from './mcp-operation.schema'
import {
  playlistImportAcceptedIntentsTable,
  playlistImportItemIntentsTable,
  playlistImportStatusesTable,
  playlistWorkerAuthoritiesTable,
} from './playlist-import-status.schema'

const attempt = '12345678-1234-4234-8234-123456789012'

const operationId = 'a'.repeat(64)

const intentHash = 'c'.repeat(64)

const authority = {
  operationId,
  actorId: 'actor',
  clientId: 'gbfm:session',
  resource: 'https://example.test/api',
  grantId: attempt,
  scopes: JSON.stringify(['catalogue:write', 'offline_access']),
  sessionId: null,
  createdAt: 100,
} as const

const seedStatus = async (database: Parameters<typeof seedMigrationUser>[0]) => {
  const db = drizzle(database)
  await seedMigrationUser(database)
  await db.insert(mcpOperations).values({
    id: operationId,
    actorId: 'actor',
    clientId: 'gbfm:session',
    inputHash: 'b'.repeat(64),
    attemptId: attempt,
    state: 'complete',
    outcome: JSON.stringify({ status: 'accepted' }),
    createdAt: 100,
    expiresAt: 86400100,
  })
  await db.insert(playlistImportStatusesTable).values({
    operationId,
    actorId: 'actor',
    clientId: 'gbfm:session',
    resource: 'https://example.test/api',
    phase: 'importing',
    createdAt: 100,
    updatedAt: 100,
    attemptId: attempt,
    generation: 1,
    leaseUntil: 60100,
  })

  return db
}

test('worker authority binds grant identity only, enforces bounds and cascades with the shared receipt', async () => {
  await using resource = await createMigratedD1Database()
  const db = await seedStatus(resource.database)

  await db.insert(playlistWorkerAuthoritiesTable).values(authority)
  expect(await db.select().from(playlistWorkerAuthoritiesTable)).toMatchObject([authority])

  const columns = await resource.database
    .prepare("SELECT name FROM pragma_table_info('playlist_worker_authorities')")
    .all<{ name: string }>()

  expect(columns.results.map((column) => column.name)).not.toEqual(
    expect.arrayContaining(['access_token', 'refresh_token', 'token_hash']),
  )

  await expect(db.insert(playlistWorkerAuthoritiesTable).values(authority)).rejects.toThrow()
  await expect(
    db.insert(playlistWorkerAuthoritiesTable).values({ ...authority, operationId: 'c'.repeat(64) }),
  ).rejects.toThrow()

  for (const set of [
    "grant_id='bad'",
    "scopes='{}'",
    "scopes='not-json'",
    "session_id='wrong\u0000session'",
    "client_id='gbfm:session\u0000x'",
    "resource=''",
    "resource='https://example.test/api\u0000'",
    'created_at=100.5',
    'created_at=-1',
  ]) {
    await expect(
      resource.database.prepare(`UPDATE playlist_worker_authorities SET ${set}`).run(),
    ).rejects.toThrow()
  }

  await expect(
    resource.database
      .prepare('UPDATE playlist_worker_authorities SET session_id=? WHERE operation_id=?')
      .bind('s'.repeat(2049), operationId)
      .run(),
  ).rejects.toThrow()
  await expect(
    resource.database
      .prepare('UPDATE playlist_worker_authorities SET resource=? WHERE operation_id=?')
      .bind('r'.repeat(2049), operationId)
      .run(),
  ).rejects.toThrow()

  await db.delete(mcpOperations)
  expect(await db.select().from(playlistWorkerAuthoritiesTable)).toEqual([])
})

test('item intents persist each bounded outcome only with matching receipt and never store provider payloads', async () => {
  await using resource = await createMigratedD1Database()
  const db = await seedStatus(resource.database)
  const childRequestId = '12345678-1234-4234-8234-123456789012'
  const childAttemptId = '22345678-1234-4234-8234-123456789012'

  const base = {
    operationId,
    itemIndex: 0,
    intentHash,
    childRequestId,
    sourceKey: 'spotify:track:track123',
    mode: 'refresh' as const,
    targetEntityId: '11111111-1111-4111-8111-111111111111',
    targetRevision: 0,
    overwriteFields: JSON.stringify(['title']),
    createdAt: 100,
    updatedAt: 100,
  }

  await db.insert(playlistImportItemIntentsTable).values([
    {
      ...base,
      itemIndex: 0,
      state: 'pending',
      entityId: null,
      failureCode: null,
      childAttemptId: null,
    },
    {
      ...base,
      itemIndex: 1,
      state: 'completed',
      entityId: 'track-1',
      failureCode: null,
      childAttemptId,
    },
    {
      ...base,
      itemIndex: 2,
      state: 'failed',
      entityId: null,
      failureCode: 'source_changed',
      childAttemptId,
    },
  ])
  expect(await db.select().from(playlistImportItemIntentsTable)).toHaveLength(3)

  await expect(
    db.insert(playlistImportItemIntentsTable).values({
      ...base,
      state: 'pending',
      entityId: null,
      failureCode: null,
      childAttemptId: null,
    }),
  ).rejects.toThrow()

  const insert = `INSERT INTO playlist_import_item_intents
    (operation_id,item_index,intent_hash,child_request_id,source_key,mode,target_entity_id,target_revision,overwrite_fields,state,entity_id,failure_code,child_attempt_id,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`

  const common = [
    operationId,
    3,
    intentHash,
    childRequestId,
    base.sourceKey,
    base.mode,
    base.targetEntityId,
    0,
    '[]',
  ]

  const invalid = [
    [...common.slice(0, 1), -1, ...common.slice(2), 'pending', null, null, null, 100, 100],
    [
      operationId,
      3,
      'short',
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      'A'.repeat(64),
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      'bad',
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      'raw url',
      base.mode,
      null,
      null,
      '[]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      'delete',
      null,
      null,
      '[]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      '11111111-1111-4111-8111-111111111111',
      null,
      '[]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '["coverImageUrl"]',
      'pending',
      null,
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'pending',
      'track-1',
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'completed',
      null,
      null,
      childAttemptId,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'completed',
      'track-3',
      null,
      null,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'failed',
      null,
      null,
      childAttemptId,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'failed',
      'track-1',
      'interrupted',
      childAttemptId,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'failed',
      null,
      'raw provider message',
      childAttemptId,
      100,
      100,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'completed',
      'track-3',
      null,
      childAttemptId,
      100,
      99,
    ],
    [
      operationId,
      3,
      intentHash,
      childRequestId,
      base.sourceKey,
      base.mode,
      null,
      null,
      '[]',
      'completed',
      'track-3',
      null,
      childAttemptId,
      100.5,
      100,
    ],
  ] as const

  for (const values of invalid) {
    await expect(
      resource.database
        .prepare(insert)
        .bind(...values)
        .run(),
    ).rejects.toThrow()
  }

  await expect(
    db.insert(playlistImportItemIntentsTable).values({
      ...base,
      operationId: 'd'.repeat(64),
      state: 'pending',
      entityId: null,
      failureCode: null,
      childAttemptId: null,
    }),
  ).rejects.toThrow()

  await db.delete(mcpOperations)
  expect(await db.select().from(playlistImportItemIntentsTable)).toEqual([])
})

test('accepted command identity is bounded, immutable, reconstructible and cascades with the receipt', async () => {
  await using resource = await createMigratedD1Database()
  const db = await seedStatus(resource.database)

  const accepted = {
    operationId,
    mode: 'import' as const,
    sourceKey: 'spotify:playlist:canonicalbuilder',
    targetPlaylistId: 'playlist',
    targetRevision: 0,
    itemLimit: 100,
    pageLimit: 50,
    overwritePolicy: 'preserve' as const,
    initialCursorOffset: 7,
    createdAt: 100,
  }

  await db.insert(playlistImportAcceptedIntentsTable).values(accepted)
  expect(await db.select().from(playlistImportAcceptedIntentsTable)).toMatchObject([accepted])
  await expect(
    db
      .update(playlistImportAcceptedIntentsTable)
      .set({ sourceKey: 'spotify:playlist:changed' })
      .where(eq(playlistImportAcceptedIntentsTable.operationId, operationId)),
  ).rejects.toThrow()
  await expect(
    db.insert(playlistImportAcceptedIntentsTable).values({
      ...accepted,
      mode: 'sync',
      overwritePolicy: 'refresh_links',
    }),
  ).rejects.toThrow()

  const insert = `INSERT INTO playlist_import_accepted_intents
    (operation_id,mode,source_key,target_playlist_id,target_revision,item_limit,page_limit,overwrite_policy,initial_cursor_offset,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?)`

  const invalid = [
    [operationId, 'delete', accepted.sourceKey, 'playlist', 0, 100, 50, 'preserve', 0, 100],
    [
      operationId,
      'import',
      'https://open.spotify.com/playlist/raw',
      'playlist',
      0,
      100,
      50,
      'preserve',
      0,
      100,
    ],
    [operationId, 'import', accepted.sourceKey, 'playlist', null, 100, 50, 'preserve', 0, 100],
    [operationId, 'sync', accepted.sourceKey, null, null, 100, 50, 'refresh_links', 0, 100],
    [operationId, 'import', accepted.sourceKey, 'playlist', 0, 100, 50, 'refresh_links', 0, 100],
    [operationId, 'import', accepted.sourceKey, 'playlist', 0, 0, 50, 'preserve', 0, 100],
    [operationId, 'import', accepted.sourceKey, 'playlist', 0, 501, 50, 'preserve', 0, 100],
    [operationId, 'import', accepted.sourceKey, 'playlist', 0, 100, 51, 'preserve', 0, 100],
    [operationId, 'import', accepted.sourceKey, 'playlist', 0, 100, 50, 'preserve', 100001, 100],
    [operationId, 'import', accepted.sourceKey, 'playlist', 0, 100, 50, 'preserve', 0, 100.5],
    ['c'.repeat(64), 'import', accepted.sourceKey, 'playlist', 0, 100, 50, 'preserve', 0, 100],
  ] as const

  await db.delete(playlistImportAcceptedIntentsTable)

  for (const values of invalid) {
    await expect(
      resource.database
        .prepare(insert)
        .bind(...values)
        .run(),
    ).rejects.toThrow()
  }

  await db.insert(playlistImportAcceptedIntentsTable).values(accepted)
  await db.delete(mcpOperations)
  expect(await db.select().from(playlistImportAcceptedIntentsTable)).toEqual([])
})
