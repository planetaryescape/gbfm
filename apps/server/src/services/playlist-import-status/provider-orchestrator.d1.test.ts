import { eq, sql } from 'drizzle-orm'
import { Context, Effect, Layer, Result, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  musicPlaylistsTable,
  musicSourceIdentitiesTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import {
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
import { BoundedSpotifySnapshots } from '@/services/canonical-music-identity/spotify-bounded-transport'
import { SpotifyPlaylistSnapshotError } from '@/services/canonical-music-identity/spotify-playlist-snapshot'
import { makeSpotifySnapshotProvider } from '@/services/canonical-music-identity/spotify-snapshot'
import { ConfigService, createConfig } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { MusicLinkScraperService } from '@/services/music-link-scraper.service'
import { S3Service } from '@/services/s3.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { makeTestS3Service } from '@/test/s3'

import { playlistImportWorkerAcceptanceStatements } from './acceptance'
import {
  type PlaylistImportSnapshots,
  resolvePlaylistImportOrchestrator,
} from './provider-orchestrator'
import { PlaylistStatusWorkerPending, processPlaylistStatusWorkerJob } from './worker-entrypoint'
import { selectPlaylistStatusDelivery } from './worker-selection'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

const acceptanceNow = 1_800_000_000_000

const sourceKey = 'spotify:playlist:importlist1'

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `80000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const acceptedIntent = {
  mode: 'import',
  sourceKey,
  targetPlaylistId: null,
  targetRevision: null,
  itemLimit: 10,
  pageLimit: 2,
  overwritePolicy: 'preserve',
  initialCursorOffset: 0,
} as const

const makeSnapshots = (
  options: {
    readonly version?: () => string
    readonly pageSourceKey?: string
  } = {},
) => {
  const version = options.version ?? (() => 'version-1')

  const pageCalls: Array<{
    readonly offset: number
    readonly limit: number
    readonly expectedSnapshotVersion?: string | undefined
  }> = []

  const metadataTracks = new Set<string>()
  const metadataPlaylists = new Set<string>()

  const metadata = makeSpotifySnapshotProvider(
    {
      getTrack: (id) =>
        Effect.sync(() => {
          metadataTracks.add(id)

          return {
            id,
            name: `Track ${id}`,
            external_urls: { spotify: `https://open.spotify.com/track/${id}` },
            album: { images: [] },
            artists: [{ name: 'Artist' }],
          }
        }),
    },
    {
      getPlaylist: (id) =>
        Effect.sync(() => {
          metadataPlaylists.add(id)

          return {
            id,
            name: 'Provider Playlist',
            description: null,
            external_urls: { spotify: `https://open.spotify.com/playlist/${id}` },
            images: [{ url: 'https://i.scdn.co/image/test' }],
          }
        }),
    },
  )

  const snapshots: PlaylistImportSnapshots = {
    metadata,
    playlistPage: (input) =>
      Effect.gen(function* () {
        pageCalls.push(input)

        if (input.offset > 0 && input.expectedSnapshotVersion === undefined)
          return yield* Effect.fail(new SpotifyPlaylistSnapshotError({ reason: 'invalid_input' }))

        const current = version()

        if (
          input.expectedSnapshotVersion !== undefined &&
          input.expectedSnapshotVersion !== current
        )
          return yield* Effect.fail(new SpotifyPlaylistSnapshotError({ reason: 'changed' }))

        const tracks = [
          {
            position: 0,
            kind: 'track' as const,
            sourceKey: 'spotify:track:track1',
            canonicalUrl: 'https://open.spotify.com/track/track1',
            title: 'Track one',
            artistNames: ['Artist'],
          },
          {
            position: 1,
            kind: 'track' as const,
            sourceKey: 'spotify:track:track2',
            canonicalUrl: 'https://open.spotify.com/track/track2',
            title: 'Track two',
            artistNames: ['Artist'],
          },
          {
            position: 2,
            kind: 'track' as const,
            sourceKey: 'spotify:track:track3',
            canonicalUrl: 'https://open.spotify.com/track/track3',
            title: 'Track three',
            artistNames: ['Artist'],
          },
        ]

        const items = tracks.slice(input.offset, input.offset + input.limit)
        const next = input.offset + items.length

        return {
          sourceKey: options.pageSourceKey ?? input.sourceKey,
          canonicalUrl: `https://open.spotify.com/playlist/${sourceKey.split(':')[2]}`,
          snapshotVersion: current,
          total: tracks.length,
          offset: input.offset,
          nextOffset: next < tracks.length ? next : null,
          items,
        }
      }),
  }

  return { snapshots, pageCalls, metadataTracks, metadataPlaylists }
}

interface IntentOverrides {
  readonly mode?: 'import' | 'sync'
  readonly sourceKey?: string
  readonly targetPlaylistId?: string | null
  readonly targetRevision?: number | null
  readonly itemLimit?: number
  readonly pageLimit?: number
  readonly overwritePolicy?: 'preserve' | 'replace_members' | 'refresh_links'
  readonly initialCursorOffset?: number
}

const setup = async (intentOverrides: IntentOverrides = {}) => {
  const fixture = await createEditorialOAuthFixture()
  const intent = { ...acceptedIntent, ...intentOverrides }
  const db = fixture.db
  await seedMusicLookups(db)
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db
    .update(session)
    .set({ expiresAt: new Date('2100-01-01T00:00:00.000Z') })
    .where(eq(session.id, 'owner-session'))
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
    normalizedInput: { sourceKey },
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
        intent,
      })

      const applied = sql`(${ctx.fence}) AND (${checked.liveGuard})
        AND EXISTS (SELECT 1 FROM playlist_import_statuses
          WHERE operation_id=${ctx.operationId} AND last_attempt_id=${ctx.attemptId})
        AND EXISTS (SELECT 1 FROM playlist_worker_authorities
          WHERE operation_id=${ctx.operationId} AND grant_id=${grantId})
        AND EXISTS (SELECT 1 FROM playlist_import_accepted_intents
          WHERE operation_id=${ctx.operationId} AND source_key=${intent.sourceKey})`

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

  const deps = Layer.mergeAll(
    Layer.succeed(Database, db),
    Layer.succeed(ConfigService, createConfig()),
    Layer.succeed(S3Service, makeTestS3Service()),
    Layer.succeed(
      MusicCoverImageFetcher,
      async () =>
        new Response(new Uint8Array([1, 2, 3]), {
          headers: { 'content-type': 'image/jpeg' },
        }),
    ),
    Layer.succeed(MusicLinkScraperService, {
      scrape: () => Effect.never,
      discoverCrossPlatformLinks: () => Effect.never,
    }),
  )

  const run = (snapshots: PlaylistImportSnapshots, maxProviderCalls = 8) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(CanonicalMusicIdentityLayer.pipe(Layer.provide(deps)))
          const identity = Context.get(context, CanonicalMusicIdentity)

          const artworkContext = yield* Layer.build(
            MusicImportArtworkLayer.pipe(
              Layer.provide(Layer.mergeAll(deps, McpArtworkStoreLayer(fixture.database))),
            ),
          )

          const artwork = Context.get(artworkContext, MusicImportArtwork)

          const service = resolvePlaylistImportOrchestrator({
            database: fixture.database,
            identity,
            snapshots,
            now: Date.now,
          })

          return yield* service({ operationId, maxProviderCalls }).pipe(
            Effect.provideService(MusicImportArtwork, artwork),
          )
        }),
      ),
    )

  const runWorker = (snapshots: PlaylistImportSnapshots, maxProviderCalls = 8) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const context = yield* Layer.build(CanonicalMusicIdentityLayer.pipe(Layer.provide(deps)))
          const identity = Context.get(context, CanonicalMusicIdentity)

          const artworkContext = yield* Layer.build(
            MusicImportArtworkLayer.pipe(
              Layer.provide(Layer.mergeAll(deps, McpArtworkStoreLayer(fixture.database))),
            ),
          )

          const artwork = Context.get(artworkContext, MusicImportArtwork)

          const workerContext = yield* Layer.build(
            Layer.mergeAll(
              Layer.succeed(Database, db),
              Layer.succeed(CanonicalMusicIdentity, identity),
              Layer.succeed(BoundedSpotifySnapshots, snapshots),
              Layer.succeed(MusicImportArtwork, artwork),
            ),
          )

          return yield* processPlaylistStatusWorkerJob({
            operationId,
            maxProviderCalls,
          }).pipe(Effect.provide(workerContext))
        }),
      ),
    )

  return {
    fixture,
    db,
    clientId,
    operationId,
    run,
    runWorker,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('bounded page import persists snapshot version before cursor advance and commits membership/items/status together', async () => {
  await using f = await setup()
  const fake = makeSnapshots()

  const result = await f.run(fake.snapshots)
  expect(result).toMatchObject({
    status: 'completed',
    phase: 'enrichment_pending',
    processed: 3,
    total: 3,
    cursorPosition: 3,
    providerSnapshotVersion: 'version-1',
  })
  expect(fake.metadataPlaylists.size).toBe(1)
  expect(fake.metadataTracks).toEqual(new Set(['track1', 'track2', 'track3']))
  const secondPage = fake.pageCalls.find((call) => call.offset === 2)
  expect(secondPage).toMatchObject({ offset: 2, limit: 1, expectedSnapshotVersion: 'version-1' })
  expect(fake.pageCalls[0]).toMatchObject({ offset: 0 })
  expect(fake.pageCalls[0]?.expectedSnapshotVersion).toBeUndefined()

  const status = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject([
    {
      phase: 'enrichment_pending',
      importedProcessed: 3,
      importFailed: 0,
      importedTotal: 3,
      providerSnapshotVersion: 'version-1',
      providerCursorPosition: 3,
      dispatchState: 'pending',
    },
  ])
  const playlistId = status[0]?.playlistId

  if (!playlistId) throw new Error('Missing imported playlist')

  const [playlist] = await f.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, playlistId))

  expect(playlist).toBeDefined()

  if (!playlist) throw new Error('Missing imported playlist row')
  expect(status[0]?.playlistRevision).toBe(playlist.revision)
  expect(playlist.revision).toBe(3)
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        sourceKey,
        state: 'resolved',
        entityType: 'playlist',
        entityId: playlistId,
      }),
      expect.objectContaining({ sourceKey: 'spotify:track:track1', state: 'resolved' }),
      expect.objectContaining({ sourceKey: 'spotify:track:track2', state: 'resolved' }),
      expect.objectContaining({ sourceKey: 'spotify:track:track3', state: 'resolved' }),
    ]),
  )
  expect(await f.db.select().from(musicTracksTable)).toHaveLength(3)

  const members = await f.fixture.database
    .prepare(
      'SELECT trackId,position FROM music_playlist_tracks WHERE playlistId=? ORDER BY position',
    )
    .bind(playlistId)
    .all<{ trackId: string; position: number }>()

  expect(members.results.map((member) => member.position)).toEqual([0, 1, 2])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toMatchObject([
    { itemIndex: 0, state: 'completed', mode: 'import' },
    { itemIndex: 1, state: 'completed', mode: 'import' },
    { itemIndex: 2, state: 'completed', mode: 'import' },
  ])
}, 30_000)

test('recovery with bounded budget persists first version before cursor advance and passes exact version across retries', async () => {
  await using f = await setup()
  const first = makeSnapshots()

  const paused = await f.run(first.snapshots, 2)
  expect(paused).toMatchObject({
    status: 'in_progress',
    providerSnapshotVersion: 'version-1',
    processed: 0,
    total: 3,
    cursorPosition: 0,
    providerCalls: 2,
  })
  expect(first.metadataPlaylists.size).toBe(1)
  expect(first.metadataTracks.size).toBe(0)

  const changed = makeSnapshots({ version: () => 'version-2' })

  const failed = await f.run(changed.snapshots, 3)
  expect(failed).toMatchObject({ status: 'failed', failureCode: 'source_changed' })
  expect(changed.pageCalls.length).toBeGreaterThan(0)
  expect(changed.pageCalls[0]?.expectedSnapshotVersion).toBe('version-1')
  expect(changed.metadataPlaylists.size).toBe(0)

  const status = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  expect(status).toMatchObject([
    {
      phase: 'failed',
      failureCode: 'source_changed',
      providerSnapshotVersion: 'version-1',
      providerCursorPosition: 0,
      importedProcessed: 0,
    },
  ])
}, 30_000)

test('paused import resumes exact stored version and cursor without re-importing playlist metadata', async () => {
  await using f = await setup()
  const first = makeSnapshots()

  const paused = await f.run(first.snapshots, 2)
  expect(paused).toMatchObject({ status: 'in_progress', providerSnapshotVersion: 'version-1' })
  expect(first.metadataPlaylists.size).toBe(1)

  const resumed = makeSnapshots()
  const completed = await f.run(resumed.snapshots, 8)
  expect(completed).toMatchObject({
    status: 'completed',
    phase: 'enrichment_pending',
    processed: 3,
    total: 3,
    cursorPosition: 3,
    providerSnapshotVersion: 'version-1',
  })
  expect(resumed.metadataPlaylists.size).toBe(0)
  expect(resumed.metadataTracks).toEqual(new Set(['track1', 'track2', 'track3']))
  expect(resumed.pageCalls.length).toBeGreaterThan(0)
  expect(resumed.pageCalls.every((call) => call.expectedSnapshotVersion === 'version-1')).toBe(true)
}, 30_000)

test('non-preserve playlist metadata recovers real staged artwork while track items preserve canonical artwork', async () => {
  await using f = await setup({ overwritePolicy: 'replace_members' })
  const fake = makeSnapshots()

  const result = await f.runWorker(fake.snapshots)
  expect(result).toMatchObject({
    status: 'completed',
    phase: 'enrichment_pending',
    processed: 3,
    total: 3,
  })
  expect(fake.metadataTracks).toEqual(new Set(['track1', 'track2', 'track3']))

  const artworkRows = await f.fixture.database
    .prepare(`SELECT entity_type AS entityType,phase,artwork_policy AS artworkPolicy,
        catalogue_revision AS catalogueRevision,associated_revision AS associatedRevision
      FROM mcp_operation_artwork ORDER BY entity_type`)
    .all<{
      entityType: string
      phase: string
      artworkPolicy: string
      catalogueRevision: number
      associatedRevision: number | null
    }>()

  expect(artworkRows.results).toEqual([
    {
      entityType: 'playlist',
      phase: 'delivered',
      artworkPolicy: 'best_effort',
      catalogueRevision: 0,
      associatedRevision: 1,
    },
  ])

  const [status] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, f.operationId))

  if (!status?.playlistId) throw new Error('Missing playlist')

  const [playlist] = await f.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, status.playlistId))

  expect(playlist?.revision).toBe(4)
  expect(status.playlistRevision).toBe(4)
}, 30_000)

test('real worker entrypoint resumes paused import and selects sync metadata worker without membership pages', async () => {
  await using f = await setup()
  const first = makeSnapshots()

  const paused = await f.runWorker(first.snapshots, 2).then(
    () => null,
    (error) => error,
  )

  expect(paused).toBeInstanceOf(PlaylistStatusWorkerPending)
  expect(first.metadataPlaylists.size).toBe(1)

  const resumed = makeSnapshots()
  const completed = await f.runWorker(resumed.snapshots, 8)
  expect(completed).toMatchObject({ status: 'completed', processed: 3, total: 3 })
  expect(resumed.metadataPlaylists.size).toBe(0)
  expect(resumed.pageCalls.every((call) => call.expectedSnapshotVersion === 'version-1')).toBe(true)

  await using f2 = await setup({
    mode: 'sync',
    targetPlaylistId: 'p',
    targetRevision: 0,
    overwritePolicy: 'refresh_links',
  })

  const unsupported = makeSnapshots()

  const rejected = await f2.runWorker(unsupported.snapshots).then(
    () => undefined,
    (error) => error,
  )

  expect(rejected).toBeInstanceOf(PlaylistStatusWorkerPending)
  expect(unsupported.metadataPlaylists.size).toBe(0)
  expect(unsupported.pageCalls).toEqual([])
}, 30_000)

test('restart duplicate delivery acks terminal import states without provider calls, mutations or outcome disclosure', async () => {
  await using f = await setup()
  const first = makeSnapshots()
  const completed = await f.runWorker(first.snapshots, 8)
  expect(completed).toMatchObject({ status: 'completed', processed: 3 })

  const readState = async () => ({
    status: await f.db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, f.operationId)),
    items: await f.db.select().from(playlistImportItemIntentsTable),
    receipts: (
      await f.fixture.database
        .prepare('SELECT id,state,outcome FROM mcp_operations ORDER BY id')
        .all()
    ).results,
    playlists: await f.db.select().from(musicPlaylistsTable),
    members: (
      await f.fixture.database
        .prepare('SELECT playlistId,trackId,position FROM music_playlist_tracks ORDER BY position')
        .all()
    ).results,
  })

  const before = await readState()
  const duplicate = makeSnapshots()
  const acked = await f.runWorker(duplicate.snapshots, 8)

  expect(acked).toEqual({
    status: 'terminal',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(duplicate.metadataPlaylists.size).toBe(0)
  expect(duplicate.metadataTracks.size).toBe(0)
  expect(duplicate.pageCalls).toEqual([])
  expect(await readState()).toEqual(before)

  await f.db
    .update(session)
    .set({ expiresAt: new Date(0) })
    .where(eq(session.id, 'owner-session'))
  const revokedDuplicate = makeSnapshots()
  const revokedAck = await f.runWorker(revokedDuplicate.snapshots, 8)
  expect(revokedAck).toEqual({
    status: 'terminal',
    operationId: f.operationId,
    providerCalls: 0,
  })
  expect(revokedDuplicate.metadataPlaylists.size).toBe(0)
  expect(revokedDuplicate.metadataTracks.size).toBe(0)
  expect(revokedDuplicate.pageCalls).toEqual([])
  expect(await readState()).toEqual(before)

  await using failedFixture = await setup()
  const pausedSnapshots = makeSnapshots()
  await expect(failedFixture.runWorker(pausedSnapshots.snapshots, 2)).rejects.toBeInstanceOf(
    PlaylistStatusWorkerPending,
  )
  const changedSnapshots = makeSnapshots({ version: () => 'version-2' })
  const failed = await failedFixture.runWorker(changedSnapshots.snapshots, 8)
  expect(failed).toMatchObject({ status: 'failed', failureCode: 'source_changed' })

  const failedBefore = await failedFixture.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, failedFixture.operationId))

  const failedDuplicate = makeSnapshots({ version: () => 'version-2' })
  const failedAck = await failedFixture.runWorker(failedDuplicate.snapshots, 8)
  expect(failedAck).toEqual({
    status: 'terminal',
    operationId: failedFixture.operationId,
    providerCalls: 0,
  })
  expect(failedDuplicate.pageCalls).toEqual([])
  expect(failedDuplicate.metadataPlaylists.size).toBe(0)
  expect(failedDuplicate.metadataTracks.size).toBe(0)
  expect(
    await failedFixture.db
      .select()
      .from(playlistImportStatusesTable)
      .where(eq(playlistImportStatusesTable.operationId, failedFixture.operationId)),
  ).toEqual(failedBefore)
}, 30_000)

test('worker delivery selection is explicit for terminal, provider stage and fenced enrichment states', () => {
  for (const phase of ['completed', 'partial', 'failed', 'interrupted', 'retired'] as const) {
    expect(selectPlaylistStatusDelivery({ mode: 'import', phase, dispatchAttempts: null })).toBe(
      'terminal_ack',
    )
    expect(selectPlaylistStatusDelivery({ mode: 'sync', phase, dispatchAttempts: null })).toBe(
      'terminal_ack',
    )
    expect(selectPlaylistStatusDelivery({ mode: 'import', phase, dispatchAttempts: 1 })).toBe(
      'terminal_ack',
    )
    expect(selectPlaylistStatusDelivery({ mode: 'sync', phase, dispatchAttempts: 1 })).toBe(
      'terminal_ack',
    )
  }

  for (const phase of ['enrichment_pending', 'enriching'] as const) {
    expect(selectPlaylistStatusDelivery({ mode: 'import', phase, dispatchAttempts: null })).toBe(
      'terminal_ack',
    )
    expect(selectPlaylistStatusDelivery({ mode: 'sync', phase, dispatchAttempts: null })).toBe(
      'terminal_ack',
    )
    expect(selectPlaylistStatusDelivery({ mode: 'import', phase, dispatchAttempts: 1 })).toBe(
      'enrichment_orchestrator',
    )
    expect(selectPlaylistStatusDelivery({ mode: 'sync', phase, dispatchAttempts: 1 })).toBe(
      'enrichment_orchestrator',
    )
  }

  expect(
    selectPlaylistStatusDelivery({ mode: 'import', phase: 'importing', dispatchAttempts: null }),
  ).toBe('import_orchestrator')
  expect(
    selectPlaylistStatusDelivery({ mode: 'sync', phase: 'importing', dispatchAttempts: null }),
  ).toBe('sync_orchestrator')
  expect(
    selectPlaylistStatusDelivery({ mode: 'import', phase: 'importing', dispatchAttempts: 1 }),
  ).toBe('unsupported')
  expect(
    selectPlaylistStatusDelivery({ mode: 'sync', phase: 'importing', dispatchAttempts: 1 }),
  ).toBe('unsupported')
})

test('source identity mismatch between pages fails closed and revoked session prevents provider work', async () => {
  await using f = await setup()
  const mismatch = makeSnapshots({ pageSourceKey: 'spotify:playlist:other' })

  const failed = await f.run(mismatch.snapshots)
  expect(failed).toMatchObject({ status: 'failed', failureCode: 'source_changed' })
  expect(mismatch.metadataTracks.size).toBe(0)
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])

  await using f2 = await setup()
  await f2.db
    .update(session)
    .set({ expiresAt: new Date(0) })
    .where(eq(session.id, 'owner-session'))
  const blocked = makeSnapshots()
  const denied = await f2.run(blocked.snapshots)
  expect(denied).toMatchObject({ status: 'access_denied' })
  expect(blocked.metadataPlaylists.size).toBe(0)
  expect(blocked.metadataTracks.size).toBe(0)
  expect(blocked.pageCalls).toEqual([])
}, 30_000)
