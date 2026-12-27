import { eq, sql } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { musicPlaylistsTable } from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { playlistImportStatusesTable } from '@/db/playlist-import-status.schema'
import { makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import {
  PlaylistEnrichmentJob,
  type PlaylistEnrichmentQueueSender,
  PlaylistEnrichmentQueueLayer,
} from '@/services/playlist-enrichment-queue'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'

import { playlistImportWorkerAcceptanceStatements } from './acceptance'
import { loadPlaylistAcceptedWorkerJob } from './accepted-intent'
import { dispatchPlaylistEnrichmentOutbox } from './outbox'
import { resolvePlaylistWorkerImportStatus } from './service'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

const acceptanceNow = 1_800_000_000_000

const expectCode = <A, E extends { readonly code: string }>(
  result: Result.Result<A, E>,
  code: string,
) =>
  Result.match(result, {
    onFailure: (failure) => expect(failure.code).toBe(code),
    onSuccess: () => expect.unreachable('Expected typed failure'),
  })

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

  return `40000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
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

  const initial = await Effect.runPromise(status.read({ operationId }))

  if (!initial.attemptId) throw new Error('Missing importing attempt')

  const enqueue = async () => {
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

    return Effect.runPromise(
      status.enqueueEnrichment({
        operationId,
        expectedRevision: progressed.revision,
        attemptId: initial.attemptId,
        generation: initial.generation,
        phase: 'importing',
        playlistId: 'playlist',
        playlistRevision: 0,
      }),
    )
  }

  const readStatus = async () => {
    const [row] = await db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, operationId))

    return row
  }

  const dispatch = (queue: PlaylistEnrichmentQueueSender, implementation?: 'selected') => {
    const input = implementation === 'selected' ? { limit: 10, implementation } : { limit: 10 }

    return Effect.runPromise(
      withTestLayer(
        dispatchPlaylistEnrichmentOutbox(input).pipe(Effect.provideService(Database, db)),
        PlaylistEnrichmentQueueLayer(queue),
      ),
    )
  }

  const loadEffect = (raw: Schema.Json) =>
    loadPlaylistAcceptedWorkerJob(raw).pipe(Effect.provideService(Database, db))

  const load = (raw: Schema.Json) => Effect.runPromise(loadEffect(raw))

  return {
    fixture,
    db,
    clientId,
    operationId,
    status,
    enqueue,
    readStatus,
    dispatch,
    load,
    loadEffect,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('accepted intent and authority recover across a crash before dispatch and reject stale locators', async () => {
  await using f = await setup()
  await f.enqueue()

  const beforeDispatch = await f.load({
    operationId: f.operationId,
    dispatchAttempts: 0,
  })

  expect(beforeDispatch.intent).toEqual({ operationId: f.operationId, ...acceptedIntent })
  expect(beforeDispatch.status).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'pending',
    dispatchAttempts: 0,
    playlistId: 'playlist',
    playlistRevision: 0,
  })

  await Effect.runPromise(
    f.status.noteDispatchAttempt({ operationId: f.operationId, expectedRevision: 2 }),
  )
  await f.db
    .update(playlistImportStatusesTable)
    .set({ nextDispatchAt: 0 })
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))
  const sent: Array<PlaylistEnrichmentJob> = []

  const dispatched = await f.dispatch({
    send: async (message) => {
      sent.push(message)
    },
  })

  expect(dispatched).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  expect(sent).toHaveLength(1)
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched playlist job')
  expect(job).toMatchObject({
    operationId: f.operationId,
    dispatchAttempts: 2,
  })

  const recovered = await f.load({
    operationId: job.operationId,
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(recovered.intent).toEqual({ operationId: f.operationId, ...acceptedIntent })
  expect(recovered.status).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'sent',
    dispatchAttempts: 2,
  })

  expectCode(
    await Effect.runPromise(
      Effect.result(f.loadEffect({ operationId: f.operationId, dispatchAttempts: 1 })),
    ),
    'conflict',
  )
  expectCode(
    await Effect.runPromise(
      Effect.result(
        f.loadEffect({
          operationId: f.operationId,
          dispatchAttempts: 2,
          playlistId: 'caller-supplied',
        }),
      ),
    ),
    'invalid_input',
  )
  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))
  expectCode(
    await Effect.runPromise(
      Effect.result(f.loadEffect({ operationId: f.operationId, dispatchAttempts: 2 })),
    ),
    'access_denied',
  )
}, 20_000)

test('selected implementation dispatches supported enrichment jobs with operation fence', async () => {
  await using f = await setup()
  await f.enqueue()
  const sent: Array<PlaylistEnrichmentJob> = []

  const result = await f.dispatch(
    {
      send: async (message) => {
        sent.push(message)
      },
    },
    'selected',
  )

  expect(result).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    playlistId: 'playlist',
    reason: 'after_import',
    operationId: f.operationId,
    dispatchAttempts: 1,
  })
  expect(await f.readStatus()).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'sent',
    dispatchAttempts: 1,
  })
}, 20_000)

test('outbox dispatch sends operation-linked queue jobs only after recording an attempt', async () => {
  await using f = await setup()
  await f.enqueue()
  const sent: Array<PlaylistEnrichmentJob> = []

  const result = await f.dispatch({
    send: async (message) => {
      sent.push(message)
    },
  })

  expect(result).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({
    playlistId: 'playlist',
    reason: 'after_import',
    operationId: f.operationId,
    dispatchAttempts: 1,
  })
  expect(
    Schema.decodeUnknownSync(PlaylistEnrichmentJob)(JSON.parse(JSON.stringify(sent[0]))),
  ).toEqual(sent[0])
  expect(await f.readStatus()).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'sent',
    dispatchAttempts: 1,
    revision: 4,
  })
  expect((await f.readStatus())?.dispatchedAt).not.toBeNull()
  expect(await f.dispatch({ send: async () => undefined })).toEqual({
    scanned: 0,
    dispatched: 0,
    skipped: 0,
    sendFailed: 0,
  })
}, 20_000)

test('lost queue acknowledgment leaves pending retryable work and retry reuses the operation identity', async () => {
  await using f = await setup()
  await f.enqueue()
  const sent: Array<PlaylistEnrichmentJob> = []
  let fail = true

  const failed = await f.dispatch({
    send: async (message) => {
      if (fail) throw new Error('disposable transport failure')
      sent.push(message)
    },
  })

  expect(failed).toEqual({ scanned: 1, dispatched: 0, skipped: 0, sendFailed: 1 })
  expect(sent).toEqual([])
  expect(await f.readStatus()).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'pending',
    dispatchAttempts: 1,
    revision: 3,
  })
  expect((await f.readStatus())?.nextDispatchAt).toBeGreaterThan(0)
  expect(await f.dispatch({ send: async () => undefined })).toEqual({
    scanned: 0,
    dispatched: 0,
    skipped: 0,
    sendFailed: 0,
  })

  await f.db
    .update(playlistImportStatusesTable)
    .set({ nextDispatchAt: 0 })
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))
  fail = false

  const retried = await f.dispatch({
    send: async (message) => {
      sent.push(message)
    },
  })

  expect(retried).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  expect(sent).toHaveLength(1)
  expect(sent[0]?.operationId).toBe(f.operationId)
  expect(await f.readStatus()).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'sent',
    dispatchAttempts: 2,
    revision: 5,
  })
}, 20_000)

test('delivery before dispatcher acknowledgment claims the enrichment without losing committed state', async () => {
  await using f = await setup()
  await f.enqueue()
  const delivered: Array<PlaylistEnrichmentJob> = []
  const attemptId = '12345678-1234-4234-8234-123456789012'

  const result = await f.dispatch({
    send: async (message) => {
      delivered.push(message)
      const current = await Effect.runPromise(f.status.read({ operationId: f.operationId }))
      await Effect.runPromise(
        f.status.acquireEnrichment({
          operationId: f.operationId,
          expectedRevision: current.revision,
          attemptId,
        }),
      )
    },
  })

  expect(result).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  expect(delivered).toHaveLength(1)
  expect(await f.readStatus()).toMatchObject({
    phase: 'enriching',
    dispatchState: 'sent',
    generation: 2,
    attemptId,
    revision: 4,
  })
}, 20_000)

test('revoked worker authority is never converted into a queue dispatch', async () => {
  await using f = await setup()
  await f.enqueue()
  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))
  const sent: Array<PlaylistEnrichmentJob> = []

  const result = await f.dispatch({
    send: async (message) => {
      sent.push(message)
    },
  })

  expect(result).toEqual({ scanned: 1, dispatched: 0, skipped: 1, sendFailed: 0 })
  expect(sent).toEqual([])
  expect(await f.readStatus()).toMatchObject({
    phase: 'enrichment_pending',
    dispatchState: 'pending',
    dispatchAttempts: 0,
    revision: 2,
  })
}, 20_000)
