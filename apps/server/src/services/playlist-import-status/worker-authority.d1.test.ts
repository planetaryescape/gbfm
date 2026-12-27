import { eq, sql } from 'drizzle-orm'
import { Effect, Option, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { musicPlaylistsTable } from '@/db/music-entity.schema'
import { oauthClient, oauthConsent, oauthResource } from '@/db/oauth.schema'
import {
  playlistImportStatusesTable,
  playlistWorkerAuthoritiesTable,
} from '@/db/playlist-import-status.schema'
import { makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import {
  decodePlaylistWorkerIdentity,
  playlistImportWorkerAcceptanceStatements,
} from './acceptance'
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

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `20000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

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

const expectCode = <A, E extends { readonly code: string }>(
  result: Result.Result<A, E>,
  code: string,
) =>
  Result.match(result, {
    onFailure: (failure) => expect(failure.code).toBe(code),
    onSuccess: () => expect.unreachable('Expected typed failure'),
  })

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

  const store = createMcpOperationStore(fixture.database)

  const checked = await Effect.runPromise(
    authority.checkpoint([
      'catalogue:write',
      'catalogue:import',
      'providers:read',
      'playlists:write',
    ]),
  )

  const accept = async () => {
    const requestId = nextRequestId()

    const result = await store.execute({
      key: {
        actorId: checked.actorId,
        clientId: checked.clientId,
        resource: checked.resource,
        operation: 'import_playlist_from_url',
        requestId,
      },
      normalizedInput: { playlistId: 'playlist', expectedRevision: 0 },
      now: acceptanceNow,
      authorize: async () => {
        const current = await Effect.runPromise(
          authority
            .checkpoint([
              'catalogue:write',
              'catalogue:import',
              'providers:read',
              'playlists:write',
            ])
            .pipe(Effect.result),
        )

        return Result.isSuccess(current)
      },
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

    if (result.status !== 'applied' && result.status !== 'replayed')
      throw new Error(`Acceptance failed: ${result.status}`)

    const worker = await Effect.runPromise(
      resolvePlaylistWorkerImportStatus({ operationId: result.operationId }).pipe(
        Effect.provideService(Database, db),
      ),
    )

    return { operationId: result.operationId, worker }
  }

  return {
    fixture,
    clientId,
    db,
    accept,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('durable worker authority tracks live role, ban, session and grant revocation', async () => {
  await using f = await setup()
  const { operationId, worker: statusWorker } = await f.accept()

  const worker = await Effect.runPromise(
    resolvePlaylistWorkerAuthority({ operationId }).pipe(Effect.provideService(Database, f.db)),
  )

  const required = [
    'catalogue:write',
    'catalogue:import',
    'providers:read',
    'playlists:write',
  ] as const

  const check = () => Effect.runPromise(worker.checkpoint(required).pipe(Effect.result))

  expect(Result.isSuccess(await check())).toBe(true)

  await f.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
  expectCode(await check(), 'access_denied')
  await f.db.update(user).set({ banned: false }).where(eq(user.id, 'owner'))

  await f.db.update(user).set({ role: 'editor' }).where(eq(user.id, 'owner'))
  expectCode(await check(), 'access_denied')
  await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

  await f.db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, f.clientId))
  expectCode(await check(), 'access_denied')
  await f.db
    .update(oauthClient)
    .set({ disabled: false })
    .where(eq(oauthClient.clientId, f.clientId))

  await f.db.update(oauthResource).set({
    allowedScopes: JSON.stringify(scopes.filter((scope) => scope !== 'providers:read')),
  })
  expectCode(await check(), 'access_denied')
  await f.db.update(oauthResource).set({ allowedScopes: JSON.stringify([...scopes]) })

  const [consent] = await f.db
    .select()
    .from(oauthConsent)
    .where(eq(oauthConsent.clientId, f.clientId))
    .limit(1)

  if (!consent?.referenceId) throw new Error('Missing OAuth fixture consent')
  const consentReferenceId = consent.referenceId
  await f.db
    .update(oauthConsent)
    .set({ scopes: JSON.stringify(['catalogue:write', 'offline_access']) })
    .where(sql`${oauthConsent.referenceId} = ${consentReferenceId}`)
  expectCode(await check(), 'access_denied')
  await f.db
    .update(oauthConsent)
    .set({ scopes: consent.scopes })
    .where(sql`${oauthConsent.referenceId} = ${consentReferenceId}`)

  await f.db
    .update(session)
    .set({ expiresAt: new Date(0) })
    .where(eq(session.id, 'owner-session'))
  expectCode(await check(), 'access_denied')
  await f.db
    .update(session)
    .set({ expiresAt: new Date('2100-01-01T00:00:00.000Z') })
    .where(eq(session.id, 'owner-session'))
  expect(Result.isSuccess(await check())).toBe(true)

  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))
  expectCode(await check(), 'access_denied')

  const statusResult = await Effect.runPromise(Effect.result(statusWorker.read({ operationId })))

  expectCode(statusResult, 'access_denied')
}, 20_000)

test('worker acceptance requires an explicit session binding and distinguishes null from absence', async () => {
  await using f = await setup()
  const { operationId } = await f.accept()

  const [row] = await f.db
    .select({
      grantId: playlistWorkerAuthoritiesTable.grantId,
      sessionId: playlistWorkerAuthoritiesTable.sessionId,
    })
    .from(playlistWorkerAuthoritiesTable)

  if (!row) throw new Error('Missing persisted playlist worker authority')
  expect(row.sessionId).toBe('owner-session')

  const verified = {
    grantId: row.grantId,
    scopes,
    sessionId: 'owner-session',
  }

  const bound = decodePlaylistWorkerIdentity(verified)
  expect(Option.isSome(bound) && bound.value.sessionId).toBe('owner-session')
  const nullable = decodePlaylistWorkerIdentity({ ...verified, sessionId: null })
  expect(Option.isSome(nullable) && nullable.value.sessionId).toBeNull()
  expect(Option.isNone(decodePlaylistWorkerIdentity({ grantId: verified.grantId, scopes }))).toBe(
    true,
  )
  expect(
    Option.isNone(
      decodePlaylistWorkerIdentity({ grantId: verified.grantId, scopes, sessionId: undefined }),
    ),
  ).toBe(true)

  const worker = await Effect.runPromise(
    resolvePlaylistWorkerImportStatus({ operationId }).pipe(Effect.provideService(Database, f.db)),
  )

  const status = await Effect.runPromise(worker.read({ operationId }))
  expect(JSON.stringify(status)).not.toMatch(/sessionId|grantId|grant_id|session_id/)
}, 20_000)

test('worker status lifecycle advances progress, resolves races and reports partial outcomes', async () => {
  await using f = await setup()
  const { operationId, worker } = await f.accept()
  const initial = await Effect.runPromise(worker.read({ operationId }))

  expect(initial).toMatchObject({
    phase: 'importing',
    revision: 0,
    generation: 1,
    importedProcessed: 0,
    importedTotal: null,
  })

  const progressed = await Effect.runPromise(
    worker.recordImportProgress({
      operationId,
      expectedRevision: 0,
      attemptId: initial.attemptId,
      generation: 1,
      phase: 'importing',
      processed: 1,
      failed: 0,
      total: 2,
    }),
  )

  expect(progressed).toMatchObject({
    phase: 'importing',
    revision: 1,
    importedProcessed: 1,
    importedTotal: 2,
  })

  const raced = await Promise.all(
    [1, 2].map(() =>
      Effect.runPromise(
        Effect.result(
          worker.recordImportProgress({
            operationId,
            expectedRevision: 1,
            attemptId: initial.attemptId,
            generation: 1,
            phase: 'importing',
            processed: 2,
            failed: 0,
            total: 2,
          }),
        ),
      ),
    ),
  )

  const winner = raced.find(Result.isSuccess)

  expect(raced.filter(Result.isSuccess)).toHaveLength(1)
  expect(raced.filter(Result.isFailure)).toHaveLength(1)
  expect(winner?.success).toMatchObject({ revision: 2, importedProcessed: 2, importedTotal: 2 })

  const queued = await Effect.runPromise(
    worker.enqueueEnrichment({
      operationId,
      expectedRevision: 2,
      attemptId: initial.attemptId,
      generation: 1,
      phase: 'importing',
      playlistId: 'playlist',
      playlistRevision: 0,
    }),
  )

  expect(queued).toMatchObject({
    phase: 'enrichment_pending',
    revision: 3,
    dispatchState: 'pending',
    playlistId: 'playlist',
  })

  const noted = await Effect.runPromise(
    worker.noteDispatchAttempt({ operationId, expectedRevision: 3 }),
  )

  expect(noted).toMatchObject({ revision: 4, dispatchAttempts: 1 })

  const attempts = [
    '12345678-1234-4234-8234-123456789012',
    '22345678-1234-4234-8234-123456789012',
  ] as const

  const acquired = await Promise.all(
    attempts.map((attemptId) =>
      Effect.runPromise(
        Effect.result(worker.acquireEnrichment({ operationId, expectedRevision: 4, attemptId })),
      ),
    ),
  )

  const claimed = acquired.find(Result.isSuccess)?.success
  expect(acquired.filter(Result.isSuccess)).toHaveLength(1)
  expect(acquired.filter(Result.isFailure)).toHaveLength(1)
  expect(claimed).toMatchObject({ phase: 'enriching', revision: 5, generation: 2 })

  if (!claimed?.attemptId) throw new Error('Missing claimed enrichment attempt')

  const enrichmentProgress = await Effect.runPromise(
    worker.recordEnrichmentProgress({
      operationId,
      expectedRevision: 5,
      attemptId: claimed.attemptId,
      generation: 2,
      phase: 'enriching',
      processed: 1,
      failed: 1,
      total: 2,
      cursorPosition: 0,
      cursorTrackId: '32345678-1234-4234-8234-123456789012',
    }),
  )

  expect(enrichmentProgress).toMatchObject({
    phase: 'enriching',
    revision: 6,
    enrichmentProcessed: 1,
    enrichmentFailed: 1,
    enrichmentTotal: 2,
    cursorPosition: 0,
  })

  const finishedProgress = await Effect.runPromise(
    worker.recordEnrichmentProgress({
      operationId,
      expectedRevision: 6,
      attemptId: claimed.attemptId,
      generation: 2,
      phase: 'enriching',
      processed: 2,
      failed: 1,
      total: 2,
      cursorPosition: 1,
      cursorTrackId: '42345678-1234-4234-8234-123456789012',
    }),
  )

  expect(finishedProgress).toMatchObject({
    revision: 7,
    enrichmentProcessed: 2,
    enrichmentFailed: 1,
  })

  const partial = await Effect.runPromise(
    worker.completeEnrichment({
      operationId,
      expectedRevision: 7,
      attemptId: claimed.attemptId,
      generation: 2,
      phase: 'enriching',
      outcome: 'partial',
      failureCode: 'provider_unavailable',
    }),
  )

  expect(partial).toMatchObject({
    phase: 'partial',
    revision: 8,
    importedProcessed: 2,
    enrichmentProcessed: 2,
    enrichmentFailed: 1,
    dispatchState: 'none',
    attemptId: null,
    leaseUntil: null,
    cursorPosition: null,
  })
  expect(partial.terminalAt).not.toBeNull()
}, 20_000)

test('expired import lease interrupts through worker authority and rejects stale renewal', async () => {
  await using f = await setup()
  const { operationId, worker } = await f.accept()
  const initial = await Effect.runPromise(worker.read({ operationId }))

  const progressed = await Effect.runPromise(
    worker.recordImportProgress({
      operationId,
      expectedRevision: initial.revision,
      attemptId: initial.attemptId,
      generation: initial.generation,
      phase: 'importing',
      processed: 1,
      failed: 0,
      total: 3,
    }),
  )

  expect(progressed).toMatchObject({ revision: 1, importedProcessed: 1 })
  await f.db
    .update(playlistImportStatusesTable)
    .set({ leaseUntil: 0 })
    .where(eq(playlistImportStatusesTable.operationId, operationId))

  const renewed = await Effect.runPromise(
    Effect.result(
      worker.renew({
        operationId,
        expectedRevision: progressed.revision,
        attemptId: initial.attemptId,
        generation: initial.generation,
        phase: 'importing',
      }),
    ),
  )

  expectCode(renewed, 'conflict')

  const interrupted = await Effect.runPromise(
    worker.interruptExpiredImport({
      operationId,
      expectedRevision: progressed.revision,
    }),
  )

  expect(interrupted).toMatchObject({
    phase: 'interrupted',
    failureCode: 'interrupted',
    revision: 2,
    attemptId: null,
    leaseUntil: null,
  })
  expect(interrupted).not.toBeNull()
}, 20_000)
