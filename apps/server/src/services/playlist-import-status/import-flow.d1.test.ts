import { eq } from 'drizzle-orm'
import { Context, Effect, Layer, Schema } from 'effect'
import { expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  musicEntityLinksTable,
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicSourceIdentitiesTable,
} from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import {
  playlistImportAcceptedIntentsTable,
  playlistImportItemIntentsTable,
  playlistImportStatusesTable,
  playlistWorkerAuthoritiesTable,
} from '@/db/playlist-import-status.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { McpActor } from '@/mcp/authorization'
import { CommandAuthority, makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { MusicImportArtwork, MusicImportArtworkLayer } from '@/mcp/music-import/artwork'
import { McpArtworkStoreLayer } from '@/mcp/operations/staged-store'
import { createMcpOperationStore, McpOperationStore } from '@/mcp/operations/store'
import type { ImportPlaylistFromUrl } from '@/mcp/playlist-edit/contracts'
import { admitPlaylistImportFromUrlEffect } from '@/mcp/playlist-edit/provider'
import { readPlaylistImportStatusEffect } from '@/mcp/playlist-edit/status'
import {
  CanonicalMusicIdentity,
  CanonicalMusicIdentityLayer,
} from '@/services/canonical-music-identity'
import { MusicCoverImageFetcher } from '@/services/canonical-music-identity/artwork-delivery'
import { BoundedSpotifySnapshots } from '@/services/canonical-music-identity/spotify-bounded-transport'
import { makeSpotifySnapshotProvider } from '@/services/canonical-music-identity/spotify-snapshot'
import { ConfigService, createConfig } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { MusicLinkScraperService } from '@/services/music-link-scraper.service'
import {
  type PlaylistEnrichmentJob,
  PlaylistEnrichmentQueue,
  PlaylistEnrichmentQueueLayer,
} from '@/services/playlist-enrichment-queue'
import { S3Service } from '@/services/s3.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'
import { makeTestS3Service } from '@/test/s3'

import { dispatchPlaylistEnrichmentOutbox } from './outbox'
import type { PlaylistImportSnapshots } from './provider-orchestrator'
import { PlaylistTrackEnrichmentLive } from './track-enrichment-adapter'
import { processPlaylistStatusWorkerJob } from './worker-entrypoint'

const scopes = [
  'catalogue:write',
  'catalogue:import',
  'providers:read',
  'playlists:write',
  'offline_access',
] as const

const scopeString = scopes.join(' ')

const sourceKey = 'spotify:playlist:FlowPlaylist1'

const playlistUrl = 'https://open.spotify.com/playlist/FlowPlaylist1'

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `b0000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
}

const makeSnapshots = () => {
  const pageCalls: Array<unknown> = []
  const metadataTracks = new Set<string>()

  const metadata = makeSpotifySnapshotProvider(
    {
      getTrack: (id) =>
        Effect.sync(() => {
          metadataTracks.add(id)

          return {
            id,
            name: `Imported ${id}`,
            external_urls: { spotify: `https://open.spotify.com/track/${id}` },
            album: { images: [] },
            artists: [{ name: 'Imported Artist' }],
          }
        }),
    },
    {
      getPlaylist: (id) =>
        Effect.sync(() => ({
          id,
          name: 'Flow Playlist',
          description: 'Imported playlist',
          external_urls: { spotify: playlistUrl },
          images: [{ url: 'https://i.scdn.co/image/flow' }],
        })),
    },
  )

  const tracks = [
    {
      position: 0,
      kind: 'track' as const,
      sourceKey: 'spotify:track:flowtrack1',
      canonicalUrl: 'https://open.spotify.com/track/flowtrack1',
      title: 'Flow one',
      artistNames: ['Imported Artist'],
    },
    {
      position: 1,
      kind: 'track' as const,
      sourceKey: 'spotify:track:flowtrack2',
      canonicalUrl: 'https://open.spotify.com/track/flowtrack2',
      title: 'Flow two',
      artistNames: ['Imported Artist'],
    },
  ]

  const snapshots: PlaylistImportSnapshots = {
    metadata,
    playlistPage: (input) =>
      Effect.sync(() => {
        pageCalls.push(input)
        const items = tracks.slice(input.offset, input.offset + input.limit)
        const next = input.offset + items.length

        return {
          sourceKey,
          canonicalUrl: playlistUrl,
          snapshotVersion: 'flow-version-1',
          total: tracks.length,
          offset: input.offset,
          nextOffset: next < tracks.length ? next : null,
          items,
        }
      }),
  }

  return { snapshots, pageCalls, metadataTracks }
}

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
  const queueSent: Array<PlaylistEnrichmentJob> = []

  const queue = {
    enqueue: (job: PlaylistEnrichmentJob) =>
      Effect.sync(() => {
        queueSent.push(job)
      }),
  }

  const admit = (input: typeof ImportPlaylistFromUrl.Type) =>
    Effect.runPromise(
      admitPlaylistImportFromUrlEffect(input).pipe(
        Effect.provideService(Database, db),
        Effect.provideService(McpOperationStore, store),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpActor, principal),
        Effect.provideService(PlaylistEnrichmentQueue, queue),
      ),
    )

  const readStatus = (input: { readonly operationId: string }) =>
    Effect.runPromise(
      readPlaylistImportStatusEffect(input).pipe(
        Effect.provideService(Database, db),
        Effect.provideService(CommandAuthority, authority),
      ),
    )

  const scraperCalls: Array<unknown> = []

  const scraper = Layer.succeed(MusicLinkScraperService, {
    scrape: () => Effect.never,
    discoverCrossPlatformLinks: (input) =>
      Effect.sync(() => {
        scraperCalls.push(input)
        const id = input.url?.endsWith('flowtrack1') ? 'flow1' : 'flow2'

        return {
          links: [
            {
              platform: 'youtube' as const,
              url: `https://www.youtube.com/watch?v=FlowYt${id}`,
              scrapedAt: new Date(123),
              metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
            },
          ],
        }
      }),
  })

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
    scraper,
  )

  const runWorker = (
    operationId: string,
    snapshots: PlaylistImportSnapshots,
    options: {
      readonly dispatchAttempts?: number | undefined
      readonly maxProviderCalls?: number
    } = {},
  ) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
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
            options.dispatchAttempts === undefined
              ? { operationId, maxProviderCalls: options.maxProviderCalls ?? 8 }
              : {
                  operationId,
                  maxProviderCalls: options.maxProviderCalls ?? 8,
                  dispatchAttempts: options.dispatchAttempts,
                }

          return yield* processPlaylistStatusWorkerJob(jobRequest).pipe(
            Effect.provide(workerContext),
          )
        }),
      ),
    )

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

  return {
    fixture,
    db,
    clientId,
    principal,
    queueSent,
    scraperCalls,
    admit,
    readStatus,
    runWorker,
    dispatch,
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('MCP import admission runs import and enrichment worker stages to completion with replay and duplicate ack', async () => {
  await using f = await setup()
  const requestId = nextRequestId()

  const input = {
    operation: 'import_playlist_from_url' as const,
    requestId,
    url: playlistUrl,
    itemLimit: 100,
  }

  const accepted = await f.admit(input)
  expect(accepted).toMatchObject({
    status: 'accepted',
    replayed: false,
    mode: 'import',
    sourceKey,
  })
  expect(f.queueSent).toHaveLength(1)
  expect(f.queueSent[0]).toMatchObject({
    reason: 'after_import',
    operationId: accepted.operationId,
  })
  expect(await f.db.select().from(playlistImportStatusesTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      phase: 'importing',
      importedProcessed: 0,
      importedTotal: null,
      dispatchState: 'none',
    },
  ])
  expect(await f.db.select().from(playlistWorkerAuthoritiesTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      grantId: f.principal.grantId,
      sessionId: 'owner-session',
    },
  ])
  expect(await f.db.select().from(playlistImportAcceptedIntentsTable)).toMatchObject([
    {
      operationId: accepted.operationId,
      mode: 'import',
      sourceKey,
      itemLimit: 100,
      pageLimit: 50,
    },
  ])

  const metadataStage = makeSnapshots()
  const imported = await f.runWorker(accepted.operationId, metadataStage.snapshots)
  expect(imported).toMatchObject({
    status: 'completed',
    phase: 'enrichment_pending',
    processed: 2,
    total: 2,
  })
  expect(metadataStage.metadataTracks).toEqual(new Set(['flowtrack1', 'flowtrack2']))
  expect(metadataStage.pageCalls).toHaveLength(2)

  const initialStatus = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, accepted.operationId))

  expect(initialStatus).toMatchObject([
    {
      phase: 'enrichment_pending',
      importedProcessed: 2,
      importFailed: 0,
      importedTotal: 2,
      providerSnapshotVersion: 'flow-version-1',
      providerCursorPosition: 2,
      dispatchState: 'pending',
    },
  ])
  const playlistId = initialStatus[0]?.playlistId

  if (!playlistId) throw new Error('Missing imported playlist revision')
  const playlistRevision = initialStatus[0]?.playlistRevision
  expect(playlistRevision).not.toBeNull()

  const { result: dispatched, sent } = await f.dispatch()
  expect(dispatched).toEqual({ scanned: 1, dispatched: 1, skipped: 0, sendFailed: 0 })
  const job = sent[0]

  if (!job?.operationId || job.dispatchAttempts === undefined)
    throw new Error('Missing dispatched enrichment job')

  const enrichmentStage = makeSnapshots()

  const completed = await f.runWorker(accepted.operationId, enrichmentStage.snapshots, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(completed).toMatchObject({
    status: 'completed',
    phase: 'completed',
    processed: 2,
    failed: 0,
    total: 2,
  })
  expect(f.scraperCalls).toHaveLength(2)

  const [finalStatus] = await f.db
    .select()
    .from(playlistImportStatusesTable)
    .where(eq(playlistImportStatusesTable.operationId, accepted.operationId))

  expect(finalStatus).toMatchObject({
    phase: 'completed',
    importedProcessed: 2,
    importedTotal: 2,
    enrichmentProcessed: 2,
    enrichmentFailed: 0,
    enrichmentTotal: 2,
    dispatchState: 'none',
    attemptId: null,
    leaseUntil: null,
  })
  expect(finalStatus?.terminalAt).not.toBeNull()
  expect(await f.readStatus({ operationId: accepted.operationId })).toMatchObject({
    operationId: accepted.operationId,
    phase: 'completed',
    importedProcessed: 2,
    importedTotal: 2,
    enrichmentProcessed: 2,
    enrichmentFailed: 0,
    enrichmentTotal: 2,
    dispatchState: 'none',
  })
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ itemIndex: 0, state: 'completed', mode: 'import' }),
      expect.objectContaining({ itemIndex: 1, state: 'completed', mode: 'import' }),
      expect.objectContaining({ itemIndex: 500, state: 'completed', mode: 'enrich' }),
      expect.objectContaining({ itemIndex: 501, state: 'completed', mode: 'enrich' }),
    ]),
  )

  const members = await f.db
    .select()
    .from(musicPlaylistTracksTable)
    .where(eq(musicPlaylistTracksTable.playlistId, playlistId))

  expect(members).toHaveLength(2)
  expect(members.map((member) => member.position).sort((a, b) => a - b)).toEqual([0, 1])
  expect(
    await f.db
      .select()
      .from(musicEntityLinksTable)
      .where(eq(musicEntityLinksTable.entityType, 'track')),
  ).toHaveLength(4)
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ sourceKey, state: 'resolved', entityType: 'playlist' }),
      expect.objectContaining({
        sourceKey: 'youtube:video:FlowYtflow1',
        state: 'resolved',
        entityType: 'track',
      }),
      expect.objectContaining({
        sourceKey: 'youtube:video:FlowYtflow2',
        state: 'resolved',
        entityType: 'track',
      }),
    ]),
  )

  const duplicate = await f.runWorker(accepted.operationId, enrichmentStage.snapshots, {
    dispatchAttempts: job.dispatchAttempts,
  })

  expect(duplicate).toEqual({
    status: 'terminal',
    operationId: accepted.operationId,
    providerCalls: 0,
  })
  expect(f.scraperCalls).toHaveLength(2)

  const replay = await f.admit(input)
  expect(replay).toEqual({ ...accepted, replayed: true })
  expect(f.queueSent).toHaveLength(1)
  expect(await f.db.select().from(playlistImportStatusesTable)).toMatchObject([
    { phase: 'completed', enrichmentProcessed: 2 },
  ])
  expect(await f.db.select().from(musicPlaylistsTable)).toHaveLength(1)
}, 40_000)
