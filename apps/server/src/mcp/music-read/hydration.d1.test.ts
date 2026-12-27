import { McpPrincipal } from '@gbfm/core/editorial-mcp'
import { eq, sql } from 'drizzle-orm'
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { Database, makeDatabaseClient } from '@/db/layer'
import {
  musicAlbumArtistsTable,
  musicAlbumsTable,
  musicArtistsTable,
  musicEntityLinksTable,
  musicLabelsTable,
  musicPlatformsTable,
  musicTrackArtistsTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { d1, db } from '@/test/database'
import { observedD1 } from '@/test/observed-d1'

import { McpActor } from '../authorization'
import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { makeMcpLayer } from '../server'
import {
  GetMusicEntitiesResult,
  MusicListResult,
  MusicKind,
  MusicRef,
  MusicRelationshipsResult,
  SearchMusicResult,
} from './contracts'
import { MusicReadServiceLayer } from './service'
import { MusicReadHandlersLayer, MusicReadToolkit } from './toolkit'

let removeRelationshipTarget: (() => Promise<void>) | undefined

const observed = observedD1(d1, async (query) => {
  if (!query.includes("'album_artist' as relationship") || !removeRelationshipTarget) return
  const remove = removeRelationshipTarget
  removeRelationshipTarget = undefined
  await remove()
})

const actor = Schema.decodeUnknownSync(McpPrincipal)({
  userId: 'hydration-reader',
  clientId: 'hydration-client',
  scopes: ['catalogue:read'],
})

const config = Schema.decodeUnknownSync(EditorialMcpSettings)({
  readScope: 'posts:read',
  environment: 'disposable-hydration',
  resourceUrl: 'https://api.example.test/mcp',
  frontendUrl: 'https://example.test',
})

const app = HttpRouter.toWebHandler(
  makeMcpLayer([], MusicReadToolkit).pipe(
    Layer.provide(MusicReadHandlersLayer),
    Layer.provide(
      MusicReadServiceLayer.pipe(
        Layer.provide(Layer.succeed(Database, makeDatabaseClient(observed.database))),
        Layer.provide(Layer.succeed(EditorialMcpConfig, config)),
      ),
    ),
    Layer.provide(HttpServer.layerServices),
  ),
  {
    disableLogger: true,
    middleware: (effect) => effect.pipe(Effect.provideService(McpActor, actor)),
  },
)

const ids = Array.from({ length: 50 }, (_, index) => `hydration-${String(index).padStart(2, '0')}`)

const sharedId = ids[0] ?? ''

const instant = new Date('2026-01-01T00:00:00Z')

const seedBatch = async (statements: ReadonlyArray<Parameters<typeof db.batch>[0][number]>) => {
  const [first, ...rest] = statements

  if (first) await db.batch([first, ...rest])
}

beforeAll(async () => {
  await seedMusicLookups(db)
  await db.insert(user).values({
    id: actor.userId,
    name: 'Hydration Reader',
    email: 'hydration@example.test',
    role: 'user',
  })
  await db.insert(musicPlatformsTable).values(
    Array.from({ length: 22 }, (_, index) => ({
      id: `fixture-${String(index).padStart(2, '0')}`,
      displayName: `Fixture ${index}`,
    })),
  )
  await db.insert(musicPlatformsTable).values({
    id: 'fixture-00-rejected',
    displayName: 'Rejected fixture',
  })
  await seedBatch(
    ids.map((id) =>
      db.insert(musicArtistsTable).values({
        id,
        name: `Hydration ${id}`,
        slug: id,
        createdAt: instant,
        updatedAt: instant,
      }),
    ),
  )
  await db.insert(musicAlbumsTable).values({
    id: sharedId,
    title: 'Hydration album',
    slug: sharedId,
  })
  await db.insert(musicTracksTable).values({
    id: sharedId,
    title: 'Hydration track',
    slug: sharedId,
  })
  await db.insert(musicTrackArtistsTable).values({
    trackId: sharedId,
    artistId: sharedId,
  })
  await db.insert(musicLabelsTable).values({
    id: sharedId,
    name: 'Hydration label',
    slug: sharedId,
    content: 'PRIVATE LABEL CONTENT',
  })
  await seedBatch(
    ids.map((id, index) =>
      db
        .insert(musicAlbumArtistsTable)
        .values({ albumId: sharedId, artistId: id, displayOrder: index }),
    ),
  )

  for (const [index, id] of ids.entries()) {
    const count = [0, 19, 20, 21][index % 4] ?? 0

    if (count === 0) continue
    await seedBatch(
      Array.from({ length: count }, (_, link) =>
        db.insert(musicEntityLinksTable).values({
          id: `${id}-${link}`,
          entityType: 'artist',
          entityId: id,
          platform: `fixture-${String(link).padStart(2, '0')}`,
          url:
            link === 0
              ? 'https://user:password@open.spotify.com/artist/unsafe'
              : `https://open.spotify.com/artist/fixture${index}x${link}?si=tracking`,
        }),
      ),
    )
  }

  await db.insert(musicEntityLinksTable).values([
    {
      id: 'album-link',
      entityType: 'album',
      entityId: sharedId,
      platform: 'spotify',
      url: 'https://open.spotify.com/album/fixture',
    },
    {
      id: 'track-link',
      entityType: 'track',
      entityId: sharedId,
      platform: 'spotify',
      url: 'https://open.spotify.com/track/fixturetrack',
    },
    {
      id: 'label-link',
      entityType: 'label',
      entityId: sharedId,
      platform: 'spotify',
      url: 'https://open.spotify.com/artist/fixturelabel',
    },
    {
      id: 'rejected-link',
      entityType: 'artist',
      entityId: ids[2] ?? '',
      platform: 'fixture-00-rejected',
      url: 'https://open.spotify.com/artist/rejected',
      status: 'rejected',
    },
  ])
})

afterAll(() => app.dispose())

const Envelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(Schema.Unknown),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const exchange = async (name: string, args: Schema.Json) => {
  observed.reset()
  const started = performance.now()

  const response = await app.handler(
    new Request(config.resourceUrl, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': name,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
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

  const body = await response.text()
  const elapsed = performance.now() - started
  expect(response.status).toBe(200)

  const data =
    body.startsWith('event:') || body.startsWith('data:')
      ? body
          .split('\n')
          .find((line) => line.startsWith('data:'))
          ?.slice(5)
      : body

  if (!data) throw new Error('Missing MCP response')
  const envelope = Schema.decodeUnknownSync(Envelope)(JSON.parse(data))
  expect(new TextEncoder().encode(body).byteLength).toBeLessThanOrEqual(256 * 1024)
  expect(body).not.toMatch(/PRIVATE|password|tracking|rejected/)

  return {
    result: envelope.result,
    queries: observed.queries.length,
    elapsed,
  }
}

const call = async <A>(name: string, args: Schema.Json, schema: Schema.Codec<A, unknown>) => {
  const response = await exchange(name, args)
  expect(response.result.isError).not.toBe(true)

  return {
    output: Schema.decodeUnknownSync(schema)(response.result.structuredContent),
    queries: response.queries,
    elapsed: response.elapsed,
  }
}

test('hydration keeps a constant query budget for mixed batches and bounded per-entity links', async () => {
  const entities = Schema.decodeUnknownSync(Schema.Array(MusicRef))([
    ...ids
      .slice(0, 44)
      .reverse()
      .map((entityId) => ({ entityType: 'artist', entityId })),
    { entityType: 'album', entityId: sharedId },
    { entityType: 'track', entityId: sharedId },
    { entityType: 'label', entityId: sharedId },
    { entityType: 'artist', entityId: ids[1] },
    { entityType: 'track', entityId: ids[1] },
    { entityType: 'artist', entityId: 'missing' },
  ])

  const run = () => call('get_music_entities', { entities }, GetMusicEntitiesResult)
  const result = await run()
  expect(result.output.results.map((item) => item.ref)).toEqual(entities)
  expect(result.output.results.map((item) => item.status)).toEqual([
    ...Array.from({ length: 48 }, () => 'found'),
    'not_found',
    'not_found',
  ])
  expect(result.output.results[42]).toEqual(result.output.results[47])

  for (const item of result.output.results) {
    if (item.status !== 'found' || item.ref.entityType !== 'artist') continue
    const index = ids.indexOf(item.ref.entityId)
    const count = [0, 19, 20, 21][index % 4] ?? 0
    expect(item.entity.links).toHaveLength(Math.max(0, Math.min(count, 20) - 1))
    expect(item.entity.linksHasMore).toBe(count > 20)
    expect(item.entity.links.map((link) => link.platform)).toEqual(
      Array.from(
        { length: Math.max(0, Math.min(count, 20) - 1) },
        (_, link) => `fixture-${String(link + 1).padStart(2, '0')}`,
      ),
    )
  }

  const album = result.output.results[44]
  expect(album?.status === 'found' && album.entity.links).toEqual([
    { platform: 'spotify', url: 'https://open.spotify.com/album/fixture' },
  ])
  const track = result.output.results[45]
  const label = result.output.results[46]

  expect(track?.status === 'found' && track.entity.links).toEqual([
    { platform: 'spotify', url: 'https://open.spotify.com/track/fixturetrack' },
  ])
  expect(label?.status === 'found' && label.entity.links).toEqual([
    { platform: 'spotify', url: 'https://open.spotify.com/artist/fixturelabel' },
  ])

  if (process.env.GBFM_HYDRATION_BENCHMARK === '1') {
    for (let index = 0; index < 5; index++) await run()
    const samples = []

    for (let index = 0; index < 30; index++) samples.push(await run())
    const timings = samples.map((sample) => sample.elapsed).sort((a, b) => a - b)
    console.log(
      JSON.stringify({
        runtime:
          'local Miniflare D1, JSON-RPC toolkit, actor injected, live account check retained',
        warmups: 5,
        samples: 30,
        p50Ms: timings[14],
        p95Ms: timings[28],
        queries: [...new Set(samples.map((sample) => sample.queries))],
      }),
    )
  }

  expect(result.queries).toBeLessThanOrEqual(3)
})

test('hydration keeps constant page budgets for filter, search and relationships', async () => {
  for (const limit of [1, 20, 50]) {
    const filtered = await call('filter_music', { entityType: 'artist', limit }, MusicListResult)
    expect(filtered.output.entities.map((entity) => entity.entityId)).toEqual(ids.slice(0, limit))
    expect(filtered.output.pagination).toEqual({ limit, offset: 0, hasMore: limit < ids.length })
    expect(filtered.queries).toBeLessThanOrEqual(3)

    const searched = await call(
      'search_music',
      { query: 'Hydration', entityType: 'artist', limit },
      SearchMusicResult,
    )

    if (searched.output.result.status !== 'complete') throw new Error('Expected complete search')
    expect(searched.output.result.entities).toEqual(filtered.output.entities)
    expect(searched.queries).toBeLessThanOrEqual(3)

    const related = await call(
      'get_music_relationships',
      { entityType: 'album', entityId: sharedId, limit },
      MusicRelationshipsResult,
    )

    expect(related.output.relationships.map((relation) => relation.entity.entityId)).toEqual(
      ids.slice(0, limit),
    )
    expect(related.queries).toBeLessThanOrEqual(5)
  }

  const empty = await call(
    'filter_music',
    { entityType: 'artist', name: 'Absent' },
    MusicListResult,
  )

  expect(empty.output.entities).toEqual([])
  expect(empty.queries).toBeLessThanOrEqual(2)
})

test('hydration skips link reads for absent references and empty relationship pages', async () => {
  const entities = Schema.decodeUnknownSync(Schema.Array(MusicRef))([
    { entityType: 'artist', entityId: 'missing' },
    { entityType: 'track', entityId: ids[1] },
    { entityType: 'artist', entityId: 'missing' },
  ])

  const missing = await call('get_music_entities', { entities }, GetMusicEntitiesResult)

  expect(missing.output.results).toEqual(entities.map((ref) => ({ status: 'not_found', ref })))
  expect(missing.queries).toBe(2)

  const empty = await call(
    'get_music_relationships',
    { entityType: 'album', entityId: sharedId, limit: 50, offset: 50 },
    MusicRelationshipsResult,
  )

  expect(empty.output.relationships).toEqual([])
  expect(empty.output.pagination.hasMore).toBe(false)
  expect(empty.queries).toBe(3)
})

test('hydration uses keyed catalogue and link access for mixed references', async () => {
  const entities = MusicKind.literals.map((entityType) => ({ entityType, entityId: sharedId }))
  await call('get_music_entities', { entities }, GetMusicEntitiesResult)
  const statements = [...observed.queries]
  const catalogue = statements.find((statement) => statement.includes('from music_artists'))
  const links = statements.find((statement) => statement.includes('music_entity_links'))

  if (!catalogue || !links) throw new Error('Missing hydration statements')

  const cataloguePlan = await d1
    .prepare(`EXPLAIN QUERY PLAN ${catalogue}`)
    .bind(...entities.map(({ entityId }) => JSON.stringify([entityId])))
    .all<{ detail: string }>()

  const linkPlan = await d1
    .prepare(`EXPLAIN QUERY PLAN ${links}`)
    .bind(JSON.stringify(entities))
    .all<{ detail: string }>()

  const catalogueDetails = cataloguePlan.results.map(({ detail }) => detail)
  const linkDetails = linkPlan.results.map(({ detail }) => detail)

  if (process.env.GBFM_HYDRATION_BENCHMARK === '1')
    console.log(JSON.stringify({ cataloguePlan: catalogueDetails, linkPlan: linkDetails }))
  expect(
    catalogueDetails.filter((detail) =>
      /SEARCH music_(artists|albums|labels|tracks) USING INDEX .* \(id=\?\)/.test(detail),
    ),
  ).toHaveLength(4)
  expect(
    linkDetails.some((detail) =>
      /SEARCH candidate USING INDEX music_entity_links_identity_uq \(entity_type=\? AND entityId=\?\)/.test(
        detail,
      ),
    ),
  ).toBe(true)
  expect(
    linkDetails.some((detail) =>
      /SEARCH l USING INDEX sqlite_autoindex_music_entity_links_1 \(id=\?\)/.test(detail),
    ),
  ).toBe(true)
  expect(linkDetails.some((detail) => detail.startsWith('CORRELATED LIST SUBQUERY'))).toBe(true)
  expect(linkDetails.some((detail) => /^SCAN (candidate|l)\b/.test(detail))).toBe(false)
})

test('hydration keeps mixed-kind relationship entities and links isolated for identical IDs', async () => {
  const related = await call(
    'get_music_relationships',
    { entityType: 'artist', entityId: sharedId },
    MusicRelationshipsResult,
  )

  expect(
    related.output.relationships.map(({ relationship, entity }) => ({
      relationship,
      entityType: entity.entityType,
      entityId: entity.entityId,
      links: entity.links,
    })),
  ).toEqual([
    {
      relationship: 'album_artist',
      entityType: 'album',
      entityId: sharedId,
      links: [{ platform: 'spotify', url: 'https://open.spotify.com/album/fixture' }],
    },
    {
      relationship: 'track_artist',
      entityType: 'track',
      entityId: sharedId,
      links: [{ platform: 'spotify', url: 'https://open.spotify.com/track/fixturetrack' }],
    },
  ])
  expect(related.queries).toBe(5)
})

test('hydration bounds indexed link work despite skewed requested and unrelated fan-out', async () => {
  try {
    await db.insert(musicArtistsTable).values([
      { id: 'skew-selected', name: 'Skew selected', slug: 'skew-selected' },
      { id: 'skew-unrequested-a', name: 'Skew unrelated A', slug: 'skew-unrequested-a' },
      { id: 'skew-unrequested-b', name: 'Skew unrelated B', slug: 'skew-unrequested-b' },
    ])
    await db.run(sql`with recursive n(i) as (
    select 0 union all select i+1 from n where i<3999
  ) insert into music_platforms (id, displayName)
    select printf('skew-%05d',i),printf('Skew platform %d',i) from n`)

    const growLinks = async (start: number, end: number) =>
      db.run(sql`with recursive n(i) as (
      select ${start} union all select i+1 from n where i<${end}
    ), entities(id) as (values('skew-selected'),('skew-unrequested-a'),('skew-unrequested-b'))
    insert into music_entity_links
      (id,entity_type,entityId,platform,url,status,createdAt,updatedAt)
    select id||'-'||i,'artist',id,printf('skew-%05d',i),
      'https://open.spotify.com/artist/skew'||i,'verified',0,0
    from n cross join entities`)

    const entities = Schema.decodeUnknownSync(Schema.Array(MusicRef))([
      { entityType: 'artist', entityId: 'skew-selected' },
      { entityType: 'album', entityId: sharedId },
    ])

    const read = async () => {
      const result = await call('get_music_entities', { entities }, GetMusicEntitiesResult)
      const statement = observed.queries.find((query) => query.includes('music_entity_links'))

      if (!statement) throw new Error('Missing link read')

      const executed = await d1.prepare(statement).bind(JSON.stringify(entities)).all()

      return { ...result, rowsRead: executed.meta.rows_read, linkRows: executed.results.length }
    }

    await growLinks(0, 39)
    const small = await read()
    await growLinks(40, 3999)
    const skewed = await read()

    expect(skewed.output).toEqual(small.output)
    expect(skewed.queries).toBe(3)
    expect(small.rowsRead).toBeGreaterThan(0)
    expect(skewed.linkRows).toBe(22)

    if (process.env.GBFM_HYDRATION_BENCHMARK === '1')
      console.log(
        JSON.stringify({ smallLinkRowsRead: small.rowsRead, skewedLinkRowsRead: skewed.rowsRead }),
      )
    expect(skewed.rowsRead).toBeLessThanOrEqual(200)
    expect(skewed.rowsRead).toBeLessThanOrEqual(small.rowsRead + 8)
  } finally {
    await db.batch([
      db
        .delete(musicEntityLinksTable)
        .where(
          sql`${musicEntityLinksTable.entityId} in ('skew-selected','skew-unrequested-a','skew-unrequested-b')`,
        ),
      db
        .delete(musicArtistsTable)
        .where(
          sql`${musicArtistsTable.id} in ('skew-selected','skew-unrequested-a','skew-unrequested-b')`,
        ),
      db.delete(musicPlatformsTable).where(sql`${musicPlatformsTable.id} like 'skew-%'`),
    ])
  }
})

test('hydration returns unavailable when a relationship target disappears after edge selection', async () => {
  await db.insert(musicAlbumsTable).values({
    id: 'race-album',
    title: 'Race album',
    slug: 'race-album',
  })
  await db.insert(musicArtistsTable).values({
    id: 'race-artist',
    name: 'Race artist',
    slug: 'race-artist',
  })
  await db.insert(musicAlbumArtistsTable).values({
    albumId: 'race-album',
    artistId: 'race-artist',
  })
  removeRelationshipTarget = async () => {
    await db.delete(musicArtistsTable).where(eq(musicArtistsTable.id, 'race-artist'))
  }

  try {
    const response = await exchange('get_music_relationships', {
      entityType: 'album',
      entityId: 'race-album',
    })

    expect(removeRelationshipTarget).toBeUndefined()
    expect(response.result.isError).toBe(true)
    expect(response.queries).toBe(4)
    expect(response.result.content.map(({ text }) => text ?? '').join('')).toContain('unavailable')
    expect(
      await db.select().from(musicArtistsTable).where(eq(musicArtistsTable.id, 'race-artist')),
    ).toEqual([])
    expect(
      await db
        .select()
        .from(musicAlbumArtistsTable)
        .where(eq(musicAlbumArtistsTable.albumId, 'race-album')),
    ).toEqual([])
  } finally {
    removeRelationshipTarget = undefined
    await db.batch([
      db.delete(musicAlbumsTable).where(eq(musicAlbumsTable.id, 'race-album')),
      db.delete(musicArtistsTable).where(eq(musicArtistsTable.id, 'race-artist')),
    ])
  }
})
