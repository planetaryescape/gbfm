import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { eq, sql } from 'drizzle-orm'
import { Context, Effect, Layer, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  musicEntityLinksTable,
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicSourceAliasesTable,
  musicSourceIdentitiesTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import {
  playlistImportAcceptedIntentsTable,
  playlistImportItemIntentsTable,
  playlistImportStatusesTable,
} from '@/db/playlist-import-status.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { MusicImportArtwork, MusicImportArtworkLayer } from '@/mcp/music-import/artwork'
import { McpArtworkStoreLayer } from '@/mcp/operations/staged-store'
import { createMcpOperationStore } from '@/mcp/operations/store'
import {
  CanonicalMusicIdentity,
  CanonicalMusicIdentityLayer,
} from '@/services/canonical-music-identity'
import { MusicCoverImageFetcher } from '@/services/canonical-music-identity/artwork-delivery'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { BoundedSpotifySnapshots } from '@/services/canonical-music-identity/spotify-bounded-transport'
import { makeSpotifySnapshotProvider } from '@/services/canonical-music-identity/spotify-snapshot'
import { ConfigService, createConfig } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { MusicLinkScraperService, MusicScraperError } from '@/services/music-link-scraper.service'
import {
  PlaylistEnrichmentQueueLayer,
  type PlaylistEnrichmentJob,
} from '@/services/playlist-enrichment-queue'
import { S3Service } from '@/services/s3.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'
import { makeTestS3Service } from '@/test/s3'

import {
  playlistImportWorkerAcceptanceAssertion,
  playlistImportWorkerAcceptanceStatements,
} from './acceptance'
import {
  type PlaylistTrackEnrichment,
  resolvePlaylistEnrichmentOrchestrator,
} from './enrichment-orchestrator'
import { dispatchPlaylistEnrichmentOutbox } from './outbox'
import type { PlaylistImportSnapshots } from './provider-orchestrator'
import { resolvePlaylistSyncOrchestrator } from './sync-orchestrator'
import { PlaylistTrackEnrichmentLive } from './track-enrichment-adapter'
import { PlaylistStatusWorkerPending, processPlaylistStatusWorkerJob } from './worker-entrypoint'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

const playlistId = 'sync-playlist'

const playlistUrl = 'https://open.spotify.com/playlist/SyncPlaylist1'

const sourceKey = 'spotify:playlist:SyncPlaylist1'

const trackId = '11111111-1111-4111-8111-111111111111'

const trackUrl = 'https://open.spotify.com/track/SyncTrack1'

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `a0000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const acceptanceNow = 1_800_000_000_000

const acceptedIntent = {
  mode: 'sync',
  sourceKey,
  targetPlaylistId: playlistId,
  targetRevision: 0,
  itemLimit: 500,
  pageLimit: 50,
  overwritePolicy: 'refresh_links',
  initialCursorOffset: 0,
} as const

const secondTrackId = '22222222-2222-4222-8222-222222222222'

const secondTrackUrl = 'https://open.spotify.com/track/SyncTrack2'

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

const receiptCount = async (database: D1Database) =>
  (
    await database
      .prepare('SELECT COUNT(*) AS count FROM mcp_operations')
      .first<{ count: number }>()
  )?.count ?? 0

const setup = async (options: { readonly secondMember?: boolean } = {}) => {
  const fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await seedMusicLookups(db)
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db
    .update(session)
    .set({ expiresAt: new Date('2100-01-01T00:00:00.000Z') })
    .where(eq(session.id, 'owner-session'))
  await db.insert(musicPlaylistsTable).values({
    id: playlistId,
    title: 'Old title',
    description: 'Old description',
    coverImageUrl: 'https://i.scdn.co/image/old',
    slug: 'sync-playlist',
    revision: 0,
  })

  const trackSource = await Effect.runPromise(
    (await import('@/services/canonical-music-identity/music-source')).parseMusicSource(
      trackUrl,
      'track',
    ),
  )

  await db.insert(musicTracksTable).values({
    id: trackId,
    title: 'Existing member',
    slug: 'existing-member',
    revision: 0,
  })
  await db.insert(musicPlaylistTracksTable).values({
    playlistId,
    trackId,
    position: 7,
  })

  if (options.secondMember) {
    const secondSource = await Effect.runPromise(
      (await import('@/services/canonical-music-identity/music-source')).parseMusicSource(
        secondTrackUrl,
        'track',
      ),
    )

    await db.insert(musicTracksTable).values({
      id: secondTrackId,
      title: 'Second member',
      slug: 'second-member',
      revision: 0,
    })
    await db.insert(musicPlaylistTracksTable).values({
      playlistId,
      trackId: secondTrackId,
      position: 8,
    })
    await db.insert(musicEntityLinksTable).values({
      entityType: 'track',
      entityId: secondTrackId,
      platform: 'spotify',
      url: secondTrackUrl,
      status: 'verified',
      metadata: { confidence: 'exact_source' },
    })
    await db.insert(musicSourceIdentitiesTable).values({
      sourceKey: secondSource.sourceKey,
      platform: 'spotify',
      sourceEntityType: 'track',
      externalId: 'SyncTrack2',
      canonicalUrl: secondTrackUrl,
      state: 'resolved',
      entityType: 'track',
      entityId: secondTrackId,
      resolvedAt: new Date(1000),
    })
  }

  await db.insert(musicEntityLinksTable).values([
    {
      entityType: 'playlist',
      entityId: playlistId,
      platform: 'spotify',
      url: playlistUrl,
      status: 'verified',
      metadata: { confidence: 'exact_source' },
    },
    {
      entityType: 'track',
      entityId: trackId,
      platform: 'spotify',
      url: trackUrl,
      status: 'verified',
      metadata: { confidence: 'exact_source' },
    },
  ])
  await db.insert(musicSourceIdentitiesTable).values([
    {
      sourceKey,
      platform: 'spotify',
      sourceEntityType: 'playlist',
      externalId: 'SyncPlaylist1',
      canonicalUrl: playlistUrl,
      state: 'resolved',
      entityType: 'playlist',
      entityId: playlistId,
      resolvedAt: new Date(1000),
    },
    {
      sourceKey: trackSource.sourceKey,
      platform: 'spotify',
      sourceEntityType: 'track',
      externalId: 'SyncTrack1',
      canonicalUrl: trackUrl,
      state: 'resolved',
      entityType: 'track',
      entityId: trackId,
      resolvedAt: new Date(1000),
    },
  ])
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
      operation: 'sync_playlist_links',
      requestId: nextRequestId(),
    },
    normalizedInput: { operation: 'sync_playlist_links', playlistId, expectedRevision: 0 },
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
      const guard = sql`EXISTS (SELECT 1 FROM music_playlists WHERE id=${playlistId} AND revision=0)
        AND EXISTS (SELECT 1 FROM music_entity_links WHERE entity_type='playlist'
          AND entityId=${playlistId} AND platform='spotify' AND url=${playlistUrl} AND status='verified')
        AND EXISTS (SELECT 1 FROM music_source_identities WHERE source_key=${sourceKey}
          AND state='resolved' AND entity_type='playlist' AND entity_id=${playlistId})`

      return {
        statements: playlistImportWorkerAcceptanceStatements({
          ctx,
          authority: checked,
          worker: {
            grantId: principal.grantId,
            scopes: principal.scopes,
            sessionId: principal.sessionId,
          },
          intent: acceptedIntent,
        }),
        assertApplied: playlistImportWorkerAcceptanceAssertion({
          ctx,
          authority: checked,
          worker: {
            grantId: principal.grantId,
            scopes: principal.scopes,
            sessionId: principal.sessionId,
          },
          intent: acceptedIntent,
          extraGuard: guard,
        }),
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

  const neverScraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () => Effect.never,
  })

  const artworkFetches: Array<string> = []

  const depsWith = (scraper: Layer.Layer<MusicLinkScraperService>) =>
    Layer.mergeAll(
      Layer.succeed(Database, db),
      Layer.succeed(ConfigService, createConfig()),
      Layer.succeed(S3Service, makeTestS3Service()),
      Layer.succeed(MusicCoverImageFetcher, async (input) => {
        artworkFetches.push(input instanceof Request ? input.url : String(input))

        return new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'content-type': 'image/jpeg' },
        })
      }),
      scraper,
    )

  const makeSnapshots = () => {
    let playlistCalls = 0
    let trackCalls = 0

    const metadata = makeSpotifySnapshotProvider(
      {
        getTrack: () =>
          Effect.sync(() => {
            trackCalls += 1

            return { id: 'unused', name: 'Unused' }
          }),
      },
      {
        getPlaylist: (id) =>
          Effect.sync(() => {
            playlistCalls += 1

            return {
              id,
              name: 'New title',
              description: 'New description',
              external_urls: { spotify: playlistUrl },
              images: [{ url: 'https://i.scdn.co/image/new' }],
            }
          }),
      },
    )

    const snapshots: PlaylistImportSnapshots = {
      metadata,
      playlistPage: () => Effect.die('Sync must not read external membership pages'),
    }

    return {
      snapshots,
      calls: () => ({ playlistCalls, trackCalls }),
    }
  }

  const dispatch = async () => {
    const sent: Array<PlaylistEnrichmentJob> = []

    const result = await Effect.runPromise(
      withTestLayer(
        dispatchPlaylistEnrichmentOutbox({ limit: 10, implementation: 'selected' }).pipe(
          Effect.provideService(Database, db),
        ),
        PlaylistEnrichmentQueueLayer({
          send: async (job) => {
            sent.push(job)
          },
        }),
      ),
    )

    return { result, sent }
  }

  const runWorker = (
    snapshots: PlaylistImportSnapshots,
    scraper: Layer.Layer<MusicLinkScraperService> = neverScraper,
    maxProviderCalls = 8,
    job?: { readonly dispatchAttempts?: number | undefined },
  ) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const deps = depsWith(scraper)

          const identityContext = yield* Layer.build(
            CanonicalMusicIdentityLayer.pipe(Layer.provide(deps)),
          )

          const identity = Context.get(identityContext, CanonicalMusicIdentity)

          const artworkContext = yield* Layer.build(
            MusicImportArtworkLayer.pipe(
              Layer.provide(Layer.mergeAll(deps, McpArtworkStoreLayer(fixture.database))),
            ),
          )

          const artwork = Context.get(artworkContext, MusicImportArtwork)

          const workerContext = yield* Layer.build(
            Layer.mergeAll(
              Layer.succeed(CanonicalMusicIdentity, identity),
              Layer.succeed(BoundedSpotifySnapshots, snapshots),
              Layer.succeed(MusicImportArtwork, artwork),
              PlaylistTrackEnrichmentLive,
              scraper,
            ).pipe(Layer.provideMerge(Layer.succeed(Database, db))),
          )

          const jobRequest =
            job?.dispatchAttempts === undefined
              ? { operationId, maxProviderCalls }
              : { operationId, maxProviderCalls, dispatchAttempts: job.dispatchAttempts }

          return yield* processPlaylistStatusWorkerJob(jobRequest).pipe(
            Effect.provide(workerContext),
          )
        }),
      ),
    )

  return {
    fixture,
    db,
    clientId,
    operationId,
    makeSnapshots,
    dispatch,
    runWorker,
    artworkFetches,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('sync worker refreshes playlist metadata, recovers staged artwork and queues current-member enrichment without touching membership', async () => {
  await using f = await setup()
  const fake = f.makeSnapshots()

  const result = await f.runWorker(fake.snapshots)
  expect(result).toMatchObject({
    status: 'completed',
    phase: 'enrichment_pending',
    processed: 0,
    total: 0,
  })
  expect(fake.calls()).toEqual({ playlistCalls: 1, trackCalls: 0 })

  const [playlist] = await f.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, playlistId))

  expect(playlist).toMatchObject({
    title: 'New title',
    description: 'New description',
    revision: 2,
  })
  expect(playlist?.coverImageUrl).toContain('/user-content/music/playlist/')

  const members = await f.db
    .select()
    .from(musicPlaylistTracksTable)
    .where(eq(musicPlaylistTracksTable.playlistId, playlistId))

  expect(members).toMatchObject([{ playlistId, trackId, position: 7 }])

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'enrichment_pending',
    playlistId,
    playlistRevision: 2,
    importedProcessed: 0,
    importFailed: 0,
    importedTotal: 0,
    enrichmentTotal: null,
    dispatchState: 'pending',
    attemptId: null,
    leaseUntil: null,
  })
  expect(await f.db.select().from(playlistImportAcceptedIntentsTable)).toMatchObject([
    { operationId: f.operationId, mode: 'sync', targetRevision: 0 },
  ])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])

  const duplicate = f.makeSnapshots()
  expect(await f.runWorker(duplicate.snapshots)).toEqual({
    status: 'terminal',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(duplicate.calls()).toEqual({ playlistCalls: 0, trackCalls: 0 })
}, 30_000)

test('sync enrichment worker enriches current members through shared discovery, completes and acks duplicates', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const { result: dispatched, sent } = await f.dispatch()
  expect(dispatched).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')
  expect(job).toMatchObject({ playlistId, reason: 'manual', dispatchAttempts: 1 })

  const scrapeCalls: Array<unknown> = []

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: (input) =>
      Effect.sync(() => {
        scrapeCalls.push(input)

        return {
          links: [
            {
              platform: 'youtube' as const,
              url: 'https://www.youtube.com/watch?v=SyncYt1',
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
          ],
        }
      }),
  })

  const result = await f.runWorker(f.makeSnapshots().snapshots, scraper, 8, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(result).toMatchObject({
    status: 'completed',
    phase: 'completed',
    processed: 1,
    failed: 0,
    total: 1,
  })
  expect(scrapeCalls).toHaveLength(1)

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ title: 'Existing member', revision: 1 })

  const youtube = await f.db
    .select()
    .from(musicEntityLinksTable)
    .where(eq(musicEntityLinksTable.entityId, trackId))

  expect(youtube).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ platform: 'spotify', status: 'verified' }),
      expect.objectContaining({
        platform: 'youtube',
        url: 'https://www.youtube.com/watch?v=SyncYt1',
        status: 'verified',
      }),
    ]),
  )
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceKey: 'youtube:video:SyncYt1',
        state: 'resolved',
        entityType: 'track',
        entityId: trackId,
      }),
    ]),
  )

  const members = await f.db
    .select()
    .from(musicPlaylistTracksTable)
    .where(eq(musicPlaylistTracksTable.playlistId, playlistId))

  expect(members).toMatchObject([{ playlistId, trackId, position: 7 }])

  const [playlist] = await f.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, playlistId))

  expect(playlist?.revision).toBe(2)

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'completed',
    importedTotal: 0,
    enrichmentProcessed: 1,
    enrichmentFailed: 0,
    enrichmentTotal: 1,
    dispatchState: 'none',
    attemptId: null,
    leaseUntil: null,
  })
  expect(status?.terminalAt).not.toBeNull()
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    {
      operationId: f.operationId,
      itemIndex: 500,
      state: 'completed',
      entityId: trackId,
      mode: 'enrich',
    },
  ])

  const duplicate = await f.runWorker(f.makeSnapshots().snapshots, scraper, 8, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(duplicate).toEqual({
    status: 'terminal',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(scrapeCalls).toHaveLength(1)
}, 30_000)

test('sync enrichment records ordinary item failure as partial while continuing current members', async () => {
  await using f = await setup({ secondMember: true })
  await f.runWorker(f.makeSnapshots().snapshots)
  const { sent } = await f.dispatch()
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  let calls = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () =>
      Effect.gen(function* () {
        calls += 1

        if (calls === 1)
          return yield* new MusicScraperError({
            provider: 'odesli',
            statusCode: 503,
            message: 'controlled provider failure',
          })

        return {
          links: [
            {
              platform: 'youtube' as const,
              url: 'https://www.youtube.com/watch?v=SyncYt2',
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
          ],
        }
      }),
  })

  const result = await f.runWorker(f.makeSnapshots().snapshots, scraper, 8, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(result).toMatchObject({
    status: 'completed',
    phase: 'partial',
    processed: 2,
    failed: 1,
    total: 2,
  })
  expect(calls).toBe(2)

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'partial',
    failureCode: 'provider_unavailable',
    enrichmentProcessed: 2,
    enrichmentFailed: 1,
    enrichmentTotal: 2,
    dispatchState: 'none',
  })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { itemIndex: 500, state: 'failed', failureCode: 'provider_unavailable' },
    { itemIndex: 501, state: 'completed', entityId: secondTrackId },
  ])

  const members = await f.db
    .select()
    .from(musicPlaylistTracksTable)
    .where(eq(musicPlaylistTracksTable.playlistId, playlistId))

  expect(members).toMatchObject([
    { playlistId, trackId, position: 7 },
    { playlistId, trackId: secondTrackId, position: 8 },
  ])
}, 30_000)

test('revocation after first item stops before later member provider work or canonical writes', async () => {
  await using f = await setup({ secondMember: true })
  await f.runWorker(f.makeSnapshots().snapshots)
  const { sent } = await f.dispatch()
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  let calls = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () =>
      Effect.sync(() => {
        calls += 1

        return {
          links: [
            {
              platform: 'youtube' as const,
              url: `https://www.youtube.com/watch?v=Revoked${calls}`,
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
          ],
        }
      }),
  })

  const first = await f
    .runWorker(f.makeSnapshots().snapshots, scraper, 1, {
      dispatchAttempts: job.dispatchAttempts,
    })
    .then(
      (value) => value,
      (cause: unknown) => cause,
    )

  expect(first).toBeInstanceOf(PlaylistStatusWorkerPending)
  expect(calls).toBe(1)

  await Effect.runPromise(f.fixture.service.disconnect(f.fixture.userId, f.clientId))

  const stopped = await f
    .runWorker(f.makeSnapshots().snapshots, scraper, 8, {
      dispatchAttempts: job.dispatchAttempts,
    })
    .then(
      (value) => value,
      (cause: unknown) => cause,
    )

  expect(stopped).toBeInstanceOf(PlaylistStatusWorkerPending)
  expect(calls).toBe(1)

  const [firstTrack] = await f.db
    .select()
    .from(musicTracksTable)
    .where(eq(musicTracksTable.id, trackId))

  const [secondTrack] = await f.db
    .select()
    .from(musicTracksTable)
    .where(eq(musicTracksTable.id, secondTrackId))

  expect(firstTrack).toMatchObject({ revision: 1 })
  expect(secondTrack).toMatchObject({ revision: 0 })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { itemIndex: 500, state: 'completed', entityId: trackId },
  ])

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'enriching',
    enrichmentProcessed: 1,
    enrichmentFailed: 0,
    enrichmentTotal: 2,
  })
}, 30_000)

test('sync enrichment skips discovery when a verified non-exact link already exists', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const { sent } = await f.dispatch()
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  await f.db.insert(musicEntityLinksTable).values({
    entityType: 'track',
    entityId: trackId,
    platform: 'youtube',
    url: 'https://www.youtube.com/watch?v=ExistingCross',
    status: 'verified',
    metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
  })

  let calls = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () =>
      Effect.sync(() => {
        calls += 1

        return { links: [] }
      }),
  })

  const result = await f.runWorker(f.makeSnapshots().snapshots, scraper, 8, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(result).toMatchObject({
    status: 'completed',
    phase: 'completed',
    processed: 1,
    failed: 0,
    total: 1,
  })
  expect(calls).toBe(0)
  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 0 })

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'completed',
    enrichmentProcessed: 1,
    enrichmentFailed: 0,
    enrichmentTotal: 1,
  })

  const members = await f.db
    .select()
    .from(musicPlaylistTracksTable)
    .where(eq(musicPlaylistTracksTable.playlistId, playlistId))

  expect(members).toMatchObject([{ playlistId, trackId, position: 7 }])
}, 30_000)

test('sync enrichment delivers staged best_effort track artwork at the pinned catalogue revision', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const { sent } = await f.dispatch()
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () =>
      Effect.succeed({
        links: [
          {
            platform: 'youtube' as const,
            url: 'https://www.youtube.com/watch?v=SyncYtArtwork',
            scrapedAt: new Date(123),
            metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
          },
        ],
        entityMeta: {
          thumbnailUrl: 'https://i.scdn.co/image/sync-track-cover',
        },
      }),
  })

  const result = await f.runWorker(f.makeSnapshots().snapshots, scraper, 8, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(result).toMatchObject({
    status: 'completed',
    phase: 'completed',
    processed: 1,
    failed: 0,
    total: 1,
  })

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 2 })
  expect(track?.coverImageUrl).toContain(`/user-content/music/track/${trackId}/`)
  expect(f.artworkFetches).toContain('https://i.scdn.co/image/sync-track-cover')

  const artworkRows = await f.fixture.database
    .prepare(`SELECT entity_type AS entityType,phase,artwork_policy AS artworkPolicy,
        catalogue_revision AS catalogueRevision,associated_revision AS associatedRevision
      FROM mcp_operation_artwork WHERE entity_type = 'track' ORDER BY entity_type`)
    .all<{
      entityType: string
      phase: string
      artworkPolicy: string
      catalogueRevision: number
      associatedRevision: number | null
    }>()

  expect(artworkRows.results).toEqual([
    {
      entityType: 'track',
      phase: 'delivered',
      artworkPolicy: 'best_effort',
      catalogueRevision: 1,
      associatedRevision: 2,
    },
  ])

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'completed',
    enrichmentProcessed: 1,
    enrichmentFailed: 0,
    enrichmentTotal: 1,
  })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { itemIndex: 500, state: 'completed', entityId: trackId },
  ])
}, 30_000)

test('real D1 revocation between discovery and claim leaves zero new or reclaimed source writes, progress or receipts', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const { sent } = await f.dispatch()
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  const revokedSource = await Effect.runPromise(
    parseMusicSource('https://www.youtube.com/watch?v=RevokedYt', 'track'),
  )

  const foreignSource = await Effect.runPromise(
    parseMusicSource('https://www.youtube.com/watch?v=ForeignYt', 'track'),
  )

  const futureLease = new Date(Date.now() + 60_000)
  const expiredLease = new Date(1000)

  await f.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: revokedSource.sourceKey,
    platform: revokedSource.platform,
    sourceEntityType: revokedSource.sourceEntityType,
    externalId: revokedSource.externalId,
    canonicalUrl: revokedSource.canonicalUrl,
    state: 'resolving',
    ownerToken: 'expired-owner',
    leaseExpiresAt: expiredLease,
    createdAt: new Date(500),
    updatedAt: new Date(500),
  })
  await f.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: foreignSource.sourceKey,
    platform: foreignSource.platform,
    sourceEntityType: foreignSource.sourceEntityType,
    externalId: foreignSource.externalId,
    canonicalUrl: foreignSource.canonicalUrl,
    state: 'resolving',
    ownerToken: 'foreign-owner',
    leaseExpiresAt: futureLease,
    createdAt: new Date(700),
    updatedAt: new Date(700),
  })
  await f.db.insert(musicSourceAliasesTable).values({
    normalizedUrl: foreignSource.normalizedUrl,
    sourceKey: foreignSource.sourceKey,
    firstSeenAt: new Date(700),
    lastSeenAt: new Date(700),
  })

  const receiptCount = async () =>
    (
      await f.fixture.database
        .prepare('SELECT COUNT(*) AS count FROM mcp_operations')
        .first<{ count: number }>()
    )?.count ?? 0

  const receiptsBefore = await receiptCount()
  let calls = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () =>
      Effect.gen(function* () {
        calls += 1
        yield* f.fixture.service.disconnect(f.fixture.userId, f.clientId).pipe(Effect.orDie)

        return {
          links: [
            {
              platform: 'youtube' as const,
              url: 'https://www.youtube.com/watch?v=RevokedYt',
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
          ],
        }
      }),
  })

  const stopped = await f
    .runWorker(f.makeSnapshots().snapshots, scraper, 8, {
      dispatchAttempts: job.dispatchAttempts,
    })
    .then(
      (value) => value,
      (cause: unknown) => cause,
    )

  expect(stopped).toBeInstanceOf(PlaylistStatusWorkerPending)
  expect(calls).toBe(1)
  expect(await receiptCount()).toBe(receiptsBefore)

  const [revoked] = await f.db
    .select()
    .from(musicSourceIdentitiesTable)
    .where(eq(musicSourceIdentitiesTable.sourceKey, revokedSource.sourceKey))

  expect(revoked).toMatchObject({
    state: 'resolving',
    ownerToken: 'expired-owner',
    leaseExpiresAt: expiredLease,
  })

  const [foreign] = await f.db
    .select()
    .from(musicSourceIdentitiesTable)
    .where(eq(musicSourceIdentitiesTable.sourceKey, foreignSource.sourceKey))

  expect(foreign).toMatchObject({
    state: 'resolving',
    ownerToken: 'foreign-owner',
    leaseExpiresAt: futureLease,
  })

  const aliases = await f.db.select().from(musicSourceAliasesTable)

  expect(aliases).toMatchObject([
    { normalizedUrl: foreignSource.normalizedUrl, sourceKey: foreignSource.sourceKey },
  ])

  const links = await f.db
    .select()
    .from(musicEntityLinksTable)
    .where(eq(musicEntityLinksTable.entityType, 'track'))

  expect(links).toMatchObject([
    {
      entityId: trackId,
      platform: 'spotify',
      url: trackUrl,
      status: 'verified',
    },
  ])

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 0, coverImageUrl: null })

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'enriching',
    enrichmentProcessed: 0,
    enrichmentFailed: 0,
    cursorPosition: null,
    cursorTrackId: null,
  })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    {
      itemIndex: 500,
      state: 'pending',
      entityId: null,
      failureCode: null,
      childAttemptId: null,
    },
  ])
}, 30_000)

test('stale worker fence rolls back new and reclaimed source claims in the same real receipt batch', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const { sent } = await f.dispatch()
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  const newSource = await Effect.runPromise(
    parseMusicSource('https://www.youtube.com/watch?v=FenceYtNew', 'track'),
  )

  const expiredSource = await Effect.runPromise(
    parseMusicSource('https://www.deezer.com/track/987654321', 'track'),
  )

  const foreignSource = await Effect.runPromise(
    parseMusicSource('https://www.youtube.com/watch?v=FenceYtForeign', 'track'),
  )

  const futureLease = new Date(Date.now() + 60_000)
  const expiredLease = new Date(1000)

  await f.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: expiredSource.sourceKey,
    platform: expiredSource.platform,
    sourceEntityType: expiredSource.sourceEntityType,
    externalId: expiredSource.externalId,
    canonicalUrl: expiredSource.canonicalUrl,
    state: 'resolving',
    ownerToken: 'expired-owner',
    leaseExpiresAt: expiredLease,
    createdAt: new Date(500),
    updatedAt: new Date(500),
  })
  await f.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: foreignSource.sourceKey,
    platform: foreignSource.platform,
    sourceEntityType: foreignSource.sourceEntityType,
    externalId: foreignSource.externalId,
    canonicalUrl: foreignSource.canonicalUrl,
    state: 'resolving',
    ownerToken: 'foreign-owner',
    leaseExpiresAt: futureLease,
    createdAt: new Date(700),
    updatedAt: new Date(700),
  })
  await f.db.insert(musicSourceAliasesTable).values({
    normalizedUrl: foreignSource.normalizedUrl,
    sourceKey: foreignSource.sourceKey,
    firstSeenAt: new Date(700),
    lastSeenAt: new Date(700),
  })

  const receiptCount = async () =>
    (
      await f.fixture.database
        .prepare('SELECT COUNT(*) AS count FROM mcp_operations')
        .first<{ count: number }>()
    )?.count ?? 0

  const receiptsBefore = await receiptCount()
  let calls = 0

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: () =>
      Effect.gen(function* () {
        calls += 1
        yield* Effect.promise(async () => {
          await f.fixture.database
            .prepare('UPDATE playlist_import_statuses SET lease_until=0 WHERE operation_id=?')
            .bind(f.operationId)
            .run()
        })

        return {
          links: [
            {
              platform: 'youtube' as const,
              url: 'https://www.youtube.com/watch?v=FenceYtNew',
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
            {
              platform: 'deezer' as const,
              url: 'https://www.deezer.com/track/987654321',
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
          ],
        }
      }),
  })

  const stopped = await f
    .runWorker(f.makeSnapshots().snapshots, scraper, 8, {
      dispatchAttempts: job.dispatchAttempts,
    })
    .then(
      (value) => value,
      (cause: unknown) => cause,
    )

  expect(stopped).toBeInstanceOf(PlaylistStatusWorkerPending)
  expect(calls).toBe(1)
  expect(await receiptCount()).toBe(receiptsBefore)

  expect(
    await f.db
      .select()
      .from(musicSourceIdentitiesTable)
      .where(eq(musicSourceIdentitiesTable.sourceKey, newSource.sourceKey)),
  ).toEqual([])

  const [expired] = await f.db
    .select()
    .from(musicSourceIdentitiesTable)
    .where(eq(musicSourceIdentitiesTable.sourceKey, expiredSource.sourceKey))

  expect(expired).toMatchObject({
    state: 'resolving',
    ownerToken: 'expired-owner',
    leaseExpiresAt: expiredLease,
  })

  const [foreign] = await f.db
    .select()
    .from(musicSourceIdentitiesTable)
    .where(eq(musicSourceIdentitiesTable.sourceKey, foreignSource.sourceKey))

  expect(foreign).toMatchObject({
    state: 'resolving',
    ownerToken: 'foreign-owner',
    leaseExpiresAt: futureLease,
  })

  const aliases = await f.db.select().from(musicSourceAliasesTable)

  expect(aliases).toMatchObject([
    { normalizedUrl: foreignSource.normalizedUrl, sourceKey: foreignSource.sourceKey },
  ])

  const links = await f.db
    .select()
    .from(musicEntityLinksTable)
    .where(eq(musicEntityLinksTable.entityType, 'track'))

  expect(links).toMatchObject([
    {
      entityId: trackId,
      platform: 'spotify',
      url: trackUrl,
      status: 'verified',
    },
  ])

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 0, coverImageUrl: null })

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject({
    phase: 'enriching',
    enrichmentProcessed: 0,
    enrichmentFailed: 0,
    cursorPosition: null,
    cursorTrackId: null,
  })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    {
      itemIndex: 500,
      state: 'pending',
      entityId: null,
      failureCode: null,
      childAttemptId: null,
    },
  ])
}, 30_000)

test('sync status root D1 failure returns unavailable with no provider calls, writes, or receipt changes', async () => {
  await using f = await setup()
  const receiptsBefore = await receiptCount(f.fixture.database)
  const statusesBefore = await f.db.select().from(playlistImportStatusesTable)
  const snapshots = f.makeSnapshots()

  const faulty = faultyDatabase(f.fixture.database, (statement) =>
    statement.includes(
      'playlist_id as playlistid,playlist_revision as playlistrevision from playlist_import_statuses',
    ),
  )

  const result = await Effect.runPromise(
    resolvePlaylistSyncOrchestrator({
      database: faulty,
      snapshots: snapshots.snapshots,
      now: Date.now,
    })({ operationId: f.operationId }),
  )

  expect(result).toMatchObject({
    status: 'unavailable',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(snapshots.calls()).toEqual({ playlistCalls: 0, trackCalls: 0 })
  expect(await receiptCount(f.fixture.database)).toBe(receiptsBefore)
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual(statusesBefore)
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])
}, 30_000)

test('sync failImport dependency failure returns unavailable without extra writes or provider calls', async () => {
  await using f = await setup()
  await f.db.delete(musicEntityLinksTable).where(eq(musicEntityLinksTable.entityId, playlistId))

  const statusesBefore = await f.db.select().from(playlistImportStatusesTable)
  const identitiesBefore = await f.db.select().from(musicSourceIdentitiesTable)
  const linksBefore = await f.db.select().from(musicEntityLinksTable)
  const receiptsBefore = await receiptCount(f.fixture.database)
  const snapshots = f.makeSnapshots()

  const faulty = faultyDatabase(
    f.fixture.database,
    (statement) =>
      statement.includes('update playlist_import_statuses') &&
      statement.includes("phase='failed'") &&
      statement.includes('failure_code='),
  )

  const result = await Effect.runPromise(
    resolvePlaylistSyncOrchestrator({
      database: faulty,
      snapshots: snapshots.snapshots,
      now: Date.now,
    })({ operationId: f.operationId }),
  )

  expect(result).toMatchObject({
    status: 'unavailable',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(snapshots.calls()).toEqual({ playlistCalls: 0, trackCalls: 0 })
  expect(await receiptCount(f.fixture.database)).toBe(receiptsBefore)
  expect(receiptsBefore).toBeGreaterThan(0)
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual(statusesBefore)
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toEqual(identitiesBefore)
  expect(await f.db.select().from(musicEntityLinksTable)).toEqual(linksBefore)
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])
}, 30_000)

test('enrichment failEnrichment dependency failure returns unavailable after prior playlist commit without extra writes', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const attemptId = crypto.randomUUID()
  const nowMs = Date.now()

  await f.fixture.database
    .prepare(`UPDATE playlist_import_statuses
      SET phase='enriching',attempt_id=?,generation=generation+1,lease_until=?,
        dispatch_state='sent',dispatched_at=?,next_dispatch_at=NULL,
        revision=revision+1,last_attempt_id=?
      WHERE operation_id=?`)
    .bind(attemptId, nowMs + 60_000, nowMs, attemptId, f.operationId)
    .run()
  await f.db
    .update(musicPlaylistsTable)
    .set({ revision: 3 })
    .where(eq(musicPlaylistsTable.id, playlistId))

  const statusesBefore = await f.db.select().from(playlistImportStatusesTable)
  const receiptsBefore = await receiptCount(f.fixture.database)

  const [playlistBefore] = await f.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, playlistId))

  const identitiesBefore = await f.db.select().from(musicSourceIdentitiesTable)
  const linksBefore = await f.db.select().from(musicEntityLinksTable)

  const faulty = faultyDatabase(
    f.fixture.database,
    (statement) =>
      statement.includes('update playlist_import_statuses') &&
      statement.includes("phase='failed'") &&
      statement.includes('failure_code='),
  )

  let enrichCalls = 0

  const enrichTrack: PlaylistTrackEnrichment = () => {
    enrichCalls += 1

    return Effect.succeed({ status: 'unavailable' })
  }

  const result = await Effect.runPromise(
    resolvePlaylistEnrichmentOrchestrator({
      database: faulty,
      now: Date.now,
      enrichTrack,
    })({ operationId: f.operationId }),
  )

  expect(result).toMatchObject({
    status: 'unavailable',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(enrichCalls).toBe(0)
  expect(await receiptCount(f.fixture.database)).toBe(receiptsBefore)
  expect(receiptsBefore).toBeGreaterThan(0)
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual(statusesBefore)
  expect(
    await f.db.select().from(musicPlaylistsTable).where(eq(musicPlaylistsTable.id, playlistId)),
  ).toEqual([playlistBefore])
  expect(playlistBefore).toMatchObject({ title: 'New title', revision: 3 })
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toEqual(identitiesBefore)
  expect(await f.db.select().from(musicEntityLinksTable)).toEqual(linksBefore)
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])
}, 30_000)

test('enrichment status root D1 failure returns unavailable with no provider calls or extra writes', async () => {
  await using f = await setup()
  await f.runWorker(f.makeSnapshots().snapshots)
  const statusesBefore = await f.db.select().from(playlistImportStatusesTable)
  const receiptsBefore = await receiptCount(f.fixture.database)

  const [playlistBefore] = await f.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, playlistId))

  const faulty = faultyDatabase(f.fixture.database, (statement) =>
    statement.includes(
      'enrichment_processed as enrichmentprocessed, enrichment_failed as enrichmentfailed,enrichment_total as enrichmenttotal',
    ),
  )

  let enrichCalls = 0

  const enrichTrack: PlaylistTrackEnrichment = () => {
    enrichCalls += 1

    return Effect.succeed({ status: 'unavailable' })
  }

  const result = await Effect.runPromise(
    resolvePlaylistEnrichmentOrchestrator({
      database: faulty,
      now: Date.now,
      enrichTrack,
    })({ operationId: f.operationId }),
  )

  expect(result).toMatchObject({
    status: 'unavailable',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(enrichCalls).toBe(0)
  expect(await receiptCount(f.fixture.database)).toBe(receiptsBefore)
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual(statusesBefore)
  expect(
    await f.db.select().from(musicPlaylistsTable).where(eq(musicPlaylistsTable.id, playlistId)),
  ).toEqual([playlistBefore])
  expect(playlistBefore).toMatchObject({ title: 'New title', revision: 2 })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])
}, 30_000)
