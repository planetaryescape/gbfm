import { eq, sql, type SQL } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { musicPlaylistsTable } from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import {
  playlistImportItemIntentsTable,
  playlistImportStatusesTable,
} from '@/db/playlist-import-status.schema'
import { makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { prepareOperationStatement } from '@/mcp/operations/persistence'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { playlistImportWorkerAcceptanceStatements } from './acceptance'
import {
  playlistImportItemIntentOutcomeAssertion,
  playlistImportItemIntentOutcomeStatement,
  playlistImportItemIntentPendingAssertion,
  playlistImportItemIntentPendingStatement,
  playlistImportItemIntentRecordedAssertion,
} from './item-intents'
import { resolvePlaylistWorkerImportStatus } from './service'
import { resolvePlaylistWorkerAuthority } from './worker-authority'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

const intentHash = 'c'.repeat(64)

const otherHash = 'd'.repeat(64)

const acceptanceNow = 1_800_000_000_000

const acceptedIntent = {
  mode: 'import',
  sourceKey: 'spotify:playlist:canonicalbuilder',
  targetPlaylistId: 'playlist',
  targetRevision: 0,
  itemLimit: 100,
  pageLimit: 50,
  overwritePolicy: 'preserve',
  initialCursorOffset: 0,
} as const

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `30000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db
    .update(session)
    .set({ expiresAt: new Date('2100-01-01T00:00:00.000Z') })
    .where(eq(session.id, 'owner-session'))
  await db.insert(musicPlaylistsTable).values({
    id: 'playlist',
    title: 'Playlist',
    slug: 'playlist',
  })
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
    normalizedInput: { playlistId: 'playlist', expectedRevision: 0 },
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

  return {
    fixture,
    db,
    clientId,
    operationId,
    status,
    authority: workerAuthority,
    worker: {
      attemptId: initial.attemptId,
      generation: initial.generation,
      phase: 'importing' as const,
    },
    prepare: (statement: SQL) => prepareOperationStatement(fixture.database, statement),
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('bounded item intent statements preserve pending evidence and guard outcomes with worker authority and child fence', async () => {
  await using f = await setup()
  const childAttemptId = '60000000-0000-4000-8000-000000000001'
  const titleFields: Array<'title'> = ['title']

  const itemAt = (index: number) => ({
    itemIndex: index,
    intentHash: index === 0 ? intentHash : `${index}`.repeat(64).slice(0, 64),
    childRequestId: `50000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    sourceKey: 'spotify:track:track123',
    mode: 'refresh' as const,
    targetEntityId: '11111111-1111-4111-8111-111111111111',
    targetRevision: 0,
    overwriteFields: titleFields,
  })

  const item = itemAt(0)
  const child = { fence: sql`1`, attemptId: childAttemptId }

  const allowed = async (predicate: SQL) => {
    const row = await f.prepare(sql`SELECT (${predicate}) AS allowed`).first<{ allowed: number }>()

    return row?.allowed === 1
  }

  const pending = (value = item) =>
    playlistImportItemIntentPendingStatement({
      prepare: f.prepare,
      authority: f.authority,
      worker: f.worker,
      item: value,
    })

  await f.fixture.database.batch([pending(), pending()])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    {
      operationId: f.operationId,
      itemIndex: 0,
      intentHash,
      childRequestId: item.childRequestId,
      sourceKey: item.sourceKey,
      state: 'pending',
      childAttemptId: null,
    },
  ])
  expect(
    await allowed(
      playlistImportItemIntentRecordedAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
      }),
    ),
  ).toBe(true)
  expect(
    await allowed(
      playlistImportItemIntentPendingAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
        child,
      }),
    ),
  ).toBe(true)
  expect(
    await allowed(
      playlistImportItemIntentPendingAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
        child: { fence: sql`0`, attemptId: childAttemptId },
      }),
    ),
  ).toBe(false)
  expect(
    await allowed(
      playlistImportItemIntentRecordedAssertion({
        authority: f.authority,
        worker: f.worker,
        item: { ...item, intentHash: otherHash },
      }),
    ),
  ).toBe(false)

  await f.fixture.database.batch([pending({ ...item, intentHash: otherHash })])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { itemIndex: 0, intentHash, state: 'pending' },
  ])

  expect(() => pending({ ...item, itemIndex: 1000 })).toThrow()

  const completed = {
    state: 'completed' as const,
    entityId: item.targetEntityId,
  }

  await f.fixture.database.batch([
    playlistImportItemIntentOutcomeStatement({
      prepare: f.prepare,
      authority: f.authority,
      worker: f.worker,
      item,
      outcome: completed,
      child,
    }),
  ])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    {
      itemIndex: 0,
      state: 'completed',
      entityId: item.targetEntityId,
      failureCode: null,
      childAttemptId,
    },
  ])
  expect(
    await allowed(
      playlistImportItemIntentPendingAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
        child,
      }),
    ),
  ).toBe(false)
  expect(
    await allowed(
      playlistImportItemIntentOutcomeAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
        outcome: completed,
        child,
      }),
    ),
  ).toBe(true)
  expect(
    await allowed(
      playlistImportItemIntentOutcomeAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
        outcome: completed,
        child: {
          fence: sql`1`,
          attemptId: '60000000-0000-4000-8000-000000000002',
        },
      }),
    ),
  ).toBe(false)
  await f.fixture.database.batch([
    playlistImportItemIntentOutcomeStatement({
      prepare: f.prepare,
      authority: f.authority,
      worker: f.worker,
      item,
      outcome: { state: 'completed', entityId: 'track-2' },
      child,
    }),
  ])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { itemIndex: 0, state: 'completed', entityId: item.targetEntityId },
  ])
  expect(
    await allowed(
      playlistImportItemIntentOutcomeAssertion({
        authority: f.authority,
        worker: f.worker,
        item,
        outcome: { state: 'completed', entityId: 'track-2' },
        child,
      }),
    ),
  ).toBe(false)

  const failedItem = itemAt(1)
  await f.fixture.database.batch([pending(failedItem)])
  const failed = { state: 'failed' as const, failureCode: 'source_changed' as const }
  await f.fixture.database.batch([
    playlistImportItemIntentOutcomeStatement({
      prepare: f.prepare,
      authority: f.authority,
      worker: f.worker,
      item: failedItem,
      outcome: failed,
      child,
    }),
  ])
  expect(
    await f.db
      .select()
      .from(playlistImportItemIntentsTable)
      .where(eq(playlistImportItemIntentsTable.itemIndex, 1)),
  ).toMatchObject([
    { itemIndex: 1, state: 'failed', entityId: null, failureCode: 'source_changed' },
  ])

  const revokedItem = itemAt(2)
  await f.fixture.database.batch([pending(revokedItem)])
  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))
  await f.fixture.database.batch([
    playlistImportItemIntentOutcomeStatement({
      prepare: f.prepare,
      authority: f.authority,
      worker: f.worker,
      item: revokedItem,
      outcome: { state: 'completed', entityId: item.targetEntityId },
      child,
    }),
    pending(itemAt(3)),
  ])
  expect(
    await f.db
      .select()
      .from(playlistImportItemIntentsTable)
      .where(eq(playlistImportItemIntentsTable.itemIndex, 2)),
  ).toMatchObject([{ state: 'pending', entityId: null, failureCode: null, childAttemptId: null }])
  expect(
    await f.db
      .select()
      .from(playlistImportItemIntentsTable)
      .where(eq(playlistImportItemIntentsTable.itemIndex, 3)),
  ).toEqual([])
  expect(
    await allowed(
      playlistImportItemIntentOutcomeAssertion({
        authority: f.authority,
        worker: f.worker,
        item: revokedItem,
        outcome: { state: 'completed', entityId: item.targetEntityId },
        child,
      }),
    ),
  ).toBe(false)
  expect(await f.db.select().from(playlistImportStatusesTable)).toMatchObject([
    { operationId: f.operationId, phase: 'importing' },
  ])
}, 20_000)
