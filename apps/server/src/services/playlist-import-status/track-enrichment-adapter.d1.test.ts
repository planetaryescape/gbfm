import type { D1Database, D1PreparedStatement } from '@cloudflare/workers-types'
import { eq, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { expect, test } from 'vitest'

import {
  musicEntityLinksTable,
  musicSourceAliasesTable,
  musicSourceIdentitiesTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import {
  playlistImportItemIntentsTable,
  playlistImportStatusesTable,
} from '@/db/playlist-import-status.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { MusicLinkScraperService } from '@/services/music-link-scraper.service'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'

import type {
  PlaylistTrackEnrichmentCoupled,
  PlaylistTrackEnrichmentInput,
} from './enrichment-orchestrator'
import { makeGuardedPlaylistTrackEnrichment } from './track-enrichment-adapter'

const trackId = '11111111-1111-4111-8111-111111111111'

const trackUrl = 'https://open.spotify.com/track/AdapterTrack1'

const sourceKey = 'spotify:track:AdapterTrack1'

const fixedNow = 1_800_000_000_000

let requestCounter = 0

const nextRequestId = () => {
  requestCounter += 1

  return `b0000000-0000-4000-8000-${String(requestCounter).padStart(12, '0')}`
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
  await seedMusicLookups(db)

  const source = await Effect.runPromise(parseMusicSource(trackUrl, 'track'))

  await db.insert(musicTracksTable).values({
    id: trackId,
    title: 'Adapter track',
    artistNames: ['Skee Mask', 'Other Artist'],
    slug: 'adapter-track',
    revision: 0,
  })
  await db.insert(musicEntityLinksTable).values({
    entityType: 'track',
    entityId: trackId,
    platform: 'spotify',
    url: trackUrl,
    status: 'verified',
    metadata: { confidence: 'exact_source' },
  })
  await db.insert(musicSourceIdentitiesTable).values({
    sourceKey: source.sourceKey,
    platform: source.platform,
    sourceEntityType: source.sourceEntityType,
    externalId: source.externalId,
    canonicalUrl: source.canonicalUrl,
    state: 'resolved',
    entityType: 'track',
    entityId: trackId,
    resolvedAt: new Date(1000),
  })

  const checkpoint = () =>
    Effect.succeed({
      actorId: 'owner',
      clientId: 'adapter-test-client',
      resource: 'https://adapter-test.localhost/mcp',
      liveGuard: sql`1`,
    })

  const makeInput = (
    options: {
      readonly database?: D1Database
      readonly artworkDelivery?: 'preserve' | 'best_effort'
      readonly coupled?: PlaylistTrackEnrichmentCoupled
    } = {},
  ): PlaylistTrackEnrichmentInput => {
    const coupled =
      options.coupled ??
      ({
        normalizedInput: { operation: 'adapter-coupled' },
        authorize: async () => true,
        build: () => ({
          statements: [],
          assertApplied: sql`1`,
          result: { accepted: true },
        }),
      } satisfies PlaylistTrackEnrichmentCoupled)

    return {
      key: {
        actorId: 'owner',
        clientId: 'adapter-test-client',
        resource: 'https://adapter-test.localhost/mcp',
        operation: 'playlist_spotify_track_enrich',
        requestId: nextRequestId(),
      },
      checkpoint,
      trackId,
      expectedRevision: 0,
      sourceKey,
      artworkDelivery: options.artworkDelivery ?? 'preserve',
      coupled,
    }
  }

  return {
    fixture,
    db,
    makeInput,
    adapter: (database: D1Database = fixture.database) =>
      makeGuardedPlaylistTrackEnrichment({ database, now: () => fixedNow }),
    [Symbol.asyncDispose]: async () => fixture[Symbol.asyncDispose](),
  }
}

test('track read storage failure returns unavailable with zero item, cursor or source writes', async () => {
  await using f = await setup()
  let coupledBuilds = 0

  const coupled: PlaylistTrackEnrichmentCoupled = {
    normalizedInput: { operation: 'adapter-coupled' },
    authorize: async () => true,
    build: () => {
      coupledBuilds += 1

      return {
        statements: [],
        assertApplied: sql`1`,
        result: { accepted: true },
      }
    },
  }

  const input = f.makeInput({ coupled })

  const database = faultyDatabase(f.fixture.database, (statement) =>
    statement.includes('select title,artistnames,coverimageurl,revision from music_tracks'),
  )

  const result = await Effect.runPromise(
    f
      .adapter(database)(input)
      .pipe(
        Effect.provideService(MusicLinkScraperService, {
          scrape: () => Effect.never,
          discoverCrossPlatformLinks: () =>
            Effect.succeed({
              links: [
                {
                  platform: 'youtube' as const,
                  url: 'https://www.youtube.com/watch?v=FaultTrack',
                  scrapedAt: new Date(123),
                },
              ],
            }),
        }),
      ),
  )

  expect(result).toEqual({ status: 'unavailable' })
  expect(coupledBuilds).toBe(0)

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 0 })

  expect(await f.db.select().from(musicEntityLinksTable)).toHaveLength(1)
  expect(await f.db.select().from(musicSourceAliasesTable)).toEqual([])
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toMatchObject([
    { sourceKey, state: 'resolved', entityId: trackId },
  ])
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual([])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])
})

test('source ownership lookup storage failure returns unavailable with zero item, cursor or source writes', async () => {
  await using f = await setup()
  let coupledBuilds = 0

  const coupled: PlaylistTrackEnrichmentCoupled = {
    normalizedInput: { operation: 'adapter-coupled' },
    authorize: async () => true,
    build: () => {
      coupledBuilds += 1

      return {
        statements: [],
        assertApplied: sql`1`,
        result: { accepted: true },
      }
    },
  }

  const input = f.makeInput({ coupled })

  const database = faultyDatabase(f.fixture.database, (statement) =>
    statement.includes('music_source_aliases'),
  )

  const result = await Effect.runPromise(
    f
      .adapter(database)(input)
      .pipe(
        Effect.provideService(MusicLinkScraperService, {
          scrape: () => Effect.never,
          discoverCrossPlatformLinks: () =>
            Effect.succeed({
              links: [
                {
                  platform: 'youtube' as const,
                  url: 'https://www.youtube.com/watch?v=FaultLookup',
                  scrapedAt: new Date(123),
                },
              ],
            }),
        }),
      ),
  )

  expect(result).toEqual({ status: 'unavailable' })
  expect(coupledBuilds).toBe(0)

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 0 })

  expect(await f.db.select().from(musicEntityLinksTable)).toHaveLength(1)
  expect(await f.db.select().from(musicSourceAliasesTable)).toEqual([])
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toMatchObject([
    { sourceKey, state: 'resolved', entityId: trackId },
  ])
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual([])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])
})

test('discovery receives canonical joined artist names and expired claims converge inside the receipt', async () => {
  await using f = await setup()

  const youtubeSource = await Effect.runPromise(
    parseMusicSource('https://www.youtube.com/watch?v=ReclaimYt', 'track'),
  )

  const foreignSource = await Effect.runPromise(
    parseMusicSource('https://www.youtube.com/watch?v=ForeignYt', 'track'),
  )

  const futureLease = new Date(fixedNow + 60_000)

  await f.db.insert(musicSourceIdentitiesTable).values({
    sourceKey: youtubeSource.sourceKey,
    platform: youtubeSource.platform,
    sourceEntityType: youtubeSource.sourceEntityType,
    externalId: youtubeSource.externalId,
    canonicalUrl: youtubeSource.canonicalUrl,
    state: 'resolving',
    ownerToken: 'stale-owner',
    leaseExpiresAt: new Date(1000),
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

  const discoveredInputs: Array<{ readonly artistName?: string | undefined }> = []

  const result = await Effect.runPromise(
    f
      .adapter()(f.makeInput())
      .pipe(
        Effect.provideService(MusicLinkScraperService, {
          scrape: () => Effect.never,
          discoverCrossPlatformLinks: (input) => {
            discoveredInputs.push(input)

            return Effect.succeed({
              links: [
                {
                  platform: 'youtube' as const,
                  url: 'https://www.youtube.com/watch?v=ReclaimYt',
                  scrapedAt: new Date(123),
                  metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
                },
              ],
            })
          },
        }),
      ),
  )

  expect(result).toMatchObject({ status: 'applied' })
  expect(discoveredInputs).toHaveLength(1)
  expect(discoveredInputs[0]).toMatchObject({ artistName: 'Skee Mask, Other Artist' })
  expect(discoveredInputs[0]?.artistName).not.toContain('[')

  const [track] = await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId))
  expect(track).toMatchObject({ revision: 1 })

  const [reclaimed] = await f.db
    .select()
    .from(musicSourceIdentitiesTable)
    .where(eq(musicSourceIdentitiesTable.sourceKey, youtubeSource.sourceKey))

  expect(reclaimed).toMatchObject({
    state: 'resolved',
    entityType: 'track',
    entityId: trackId,
    ownerToken: null,
    leaseExpiresAt: null,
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

  const foreignAliases = await f.db
    .select()
    .from(musicSourceAliasesTable)
    .where(eq(musicSourceAliasesTable.sourceKey, foreignSource.sourceKey))

  expect(foreignAliases).toMatchObject([
    { normalizedUrl: foreignSource.normalizedUrl, sourceKey: foreignSource.sourceKey },
  ])
}, 30_000)

test('coupled authorization exception returns unavailable and observed denial remains access_denied with zero writes', async () => {
  await using f = await setup()
  let builds = 0
  let calls = 0

  const exceptionCoupled: PlaylistTrackEnrichmentCoupled = {
    normalizedInput: { operation: 'adapter-coupled' },
    authorize: async () => {
      calls += 1

      if (calls === 1) return true

      throw new Error('Injected authorization failure')
    },
    build: () => {
      builds += 1

      return {
        statements: [],
        assertApplied: sql`1`,
        result: { accepted: true },
      }
    },
  }

  const unavailable = await Effect.runPromise(
    f.adapter()(f.makeInput({ coupled: exceptionCoupled, artworkDelivery: 'best_effort' })),
  )

  expect(unavailable).toEqual({ status: 'unavailable' })
  expect(builds).toBe(0)
  expect(await f.db.select().from(musicSourceAliasesTable)).toEqual([])
  expect(await f.db.select().from(musicEntityLinksTable)).toHaveLength(1)
  expect(await f.db.select().from(musicSourceIdentitiesTable)).toMatchObject([
    { sourceKey, state: 'resolved', entityId: trackId },
  ])
  expect(await f.db.select().from(playlistImportStatusesTable)).toEqual([])
  expect(await f.db.select().from(playlistImportItemIntentsTable)).toEqual([])

  const denial = await Effect.runPromise(
    f.adapter()(
      f.makeInput({
        artworkDelivery: 'best_effort',
        coupled: {
          normalizedInput: { operation: 'adapter-coupled' },
          authorize: async () => false,
          build: () => {
            builds += 1

            return {
              statements: [],
              assertApplied: sql`1`,
              result: { accepted: true },
            }
          },
        },
      }),
    ),
  )

  expect(denial).toEqual({ status: 'access_denied' })
  expect(builds).toBe(0)
}, 30_000)
