import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { audioCreators, audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import * as schema from '@/db/exports'
import { replaceEntityLabels } from '@/db/labels'
import { Database } from '@/db/layer'
import {
  listeningCollectionsTable,
  listeningMembershipsTable,
  savedMixesTable,
} from '@/db/listening.schema'
import { musicLabelsTable } from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { releasesTable } from '@/db/release.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { makeMcpRoutes } from '@/http/editorial-mcp.routes'
import { AuthLive } from '@/lib/auth'
import { MdxServiceLayer } from '@/lib/mdx'
import { composeMcpToolkits } from '@/mcp/server'
import { AudioServiceLayer } from '@/services/audio.service'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { RecordingEmailTransportLayer } from '@/services/email-transport.service'
import { publicListeningCollectionsPage } from '@/services/listening.service'
import { PostServiceLayer } from '@/services/post.service'
import { ReleaseServiceLayer } from '@/services/release.service'
import { ShowServiceLayer } from '@/services/show.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import type { JsonValue } from '../operations/store'
import {
  ManagedEditorialPage,
  ManagedMixPage,
  ManagedShowPage,
  PublicAudioPage,
  PublicCollectionPage,
  PublicReleaseResult,
  PublicShowPage,
} from './contracts'
import { ContentBrowseHandlersLive, ContentBrowseToolkit } from './toolkit'

const ToolList = Schema.Struct({
  result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
})

const decodeResult = <A>(schema: Schema.Codec<A, unknown>, body: Schema.Json | null): A =>
  Schema.decodeUnknownSync(Schema.Struct({ result: Schema.Struct({ structuredContent: schema }) }))(
    body,
  ).result.structuredContent

const errorText = (body: Schema.Json | null) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.Struct({
        isError: Schema.Literal(true),
        content: Schema.Array(Schema.Struct({ text: Schema.String })),
      }),
    }),
  )(body).result.content[0]?.text ?? ''

const harness = async (queries?: Array<string>) => {
  const fixture = await createEditorialOAuthFixture()

  const scopes = ['creator:read', 'content:read', 'offline_access']

  await fixture.register()
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes) })

  const clientId = await fixture.register(scopes.join(' '))

  const tokenFor = async (actorId: string, granted = scopes) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(
          clientId,
          await fixture.authorize(clientId, actorId, granted.join(' ')),
        )
      ).json(),
    )

  const owner = await tokenFor('owner')

  const other = await tokenFor('other')

  const reader = await tokenFor('reader', ['content:read', 'offline_access'])

  const creatorOnly = await tokenFor('owner', ['creator:read', 'offline_access'])

  const contentOnly = await tokenFor('reader', ['content:read', 'offline_access'])

  const both = await tokenFor('owner')

  const configuration = Layer.succeed(ConfigService, {
    ...fixture.config,
    auth: {
      ...fixture.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  })

  const database = Layer.succeed(
    Database,
    queries === undefined
      ? fixture.db
      : drizzle(fixture.database, {
          schema,
          logger: {
            logQuery: (query) => {
              queries.push(query)
            },
          },
        }),
  )

  const base = Layer.mergeAll(
    configuration,
    MdxServiceLayer,
    UnavailableObjectStoreClientLayer,
    UploadAssetServiceLayer,
  ).pipe(Layer.provideMerge(database))

  const email = EmailDeliveryLive.pipe(
    Layer.provide(RecordingEmailTransportLayer),
    Layer.provide(base),
  )

  const services = Layer.mergeAll(
    base,
    PostServiceLayer.pipe(Layer.provide(base)),
    AudioServiceLayer.pipe(Layer.provide(base)),
    ShowServiceLayer.pipe(Layer.provide(base)),
    ReleaseServiceLayer.pipe(Layer.provide(base)),
    EditorialOAuthLive.pipe(Layer.provide(base)),
    AuthLive.pipe(Layer.provide(email), Layer.provide(base)),
  )

  const app = HttpRouter.toWebHandler(
    makeMcpRoutes(composeMcpToolkits(ContentBrowseToolkit), ContentBrowseHandlersLive).pipe(
      Layer.provide(services),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )

  const call = async (
    name: string,
    input: JsonValue,
    accessToken: Redacted.Redacted = both.access_token,
  ) => {
    const response = await app.handler(
      new Request(fixture.config.mcp.resourceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/call',
          'mcp-name': name,
          authorization: `Bearer ${Redacted.value(accessToken)}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name,
            arguments: input,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )

    const body = await response.text()

    return body.length === 0
      ? null
      : Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(body)
  }

  const list = async (accessToken: Redacted.Redacted) => {
    const response = await app.handler(
      new Request(fixture.config.mcp.resourceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': 'tools/list',
          'mcp-name': '',
          authorization: `Bearer ${Redacted.value(accessToken)}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {
            name: '',
            arguments: {},
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )

    const body = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(await response.text())

    return Schema.decodeUnknownSync(ToolList)(body).result.tools.map((tool) => tool.name)
  }

  return {
    fixture,
    owner,
    other,
    reader,
    creatorOnly,
    contentOnly,
    both,
    call,
    list,
    [Symbol.asyncDispose]: async () => {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

const seedLabels = async (h: Awaited<ReturnType<typeof harness>>) => {
  const now = Date.now()
  await h.fixture.db.insert(musicLabelsTable).values([
    {
      id: 'release-label-published',
      name: 'Published Label',
      slug: 'release-label-published',
      content: '',
      publishedAt: new Date(now - 100_000),
    },
    {
      id: 'release-label-future',
      name: 'Future Label',
      slug: 'release-label-future',
      content: '',
      publishedAt: new Date(now + 100_000),
    },
  ])

  return { now }
}

const seedReleases = async (h: Awaited<ReturnType<typeof harness>>, now: number) => {
  await h.fixture.db.insert(releasesTable).values([
    {
      id: 'release-public',
      title: 'Public Release',
      slug: 'public-release',
      description: 'Public description',
      content: 'SECRET_RELEASE_BODY',
      thumbnailUrl: 'https://private.example/SECRET_RELEASE_ART.png',
      draft: false,
      labelId: 'release-label-published',
      releaseDate: new Date(now - 10_000),
      streamingLinks: [{ platform: 'Spotify', url: 'https://open.spotify.com/album/public' }],
      createdAt: new Date(now - 20_000),
      updatedAt: new Date(now - 15_000),
    },
    {
      id: 'release-draft',
      title: 'Draft Release',
      slug: 'draft-release',
      content: 'SECRET_DRAFT_RELEASE_BODY',
      draft: true,
      labelId: 'release-label-published',
      createdAt: new Date(now - 20_000),
      updatedAt: new Date(now - 15_000),
    },
    {
      id: 'release-future-label',
      title: 'Future Label Release',
      slug: 'future-release',
      content: 'SECRET_FUTURE_RELEASE_BODY',
      draft: false,
      labelId: 'release-label-future',
      createdAt: new Date(now - 20_000),
      updatedAt: new Date(now - 15_000),
    },
  ])

  await replaceEntityLabels(h.fixture.db, 'release', 'release-public', { tags: ['ambient'] })
}

const seedContent = async (h: Awaited<ReturnType<typeof harness>>) => {
  const now = Date.now()

  const base = now - 50_000

  for (const [ownerId, prefix] of [
    ['owner', 'owner'],
    ['other', 'other'],
  ] as const) {
    await h.fixture.db.insert(postsTable).values([
      {
        id: `${prefix}-editorial-published`,
        slug: `${prefix}-editorial-published`,
        type: 'post',
        title: `${prefix} published editorial`,
        description: `${prefix} description`,
        content: 'SECRET_EDITORIAL_BODY',
        thumbnailUrl: 'https://private.example/SECRET_EDITORIAL_ART.png',
        bannerImageUrl: 'https://private.example/SECRET_EDITORIAL_BANNER.png',
        draft: false,
        createdAt: new Date(base + 1),
        updatedAt: new Date(base + 2),
      },
      {
        id: `${prefix}-editorial-draft`,
        slug: `${prefix}-editorial-draft`,
        type: 'post',
        title: `${prefix} draft editorial`,
        content: 'SECRET_EDITORIAL_DRAFT_BODY',
        draft: true,
        createdAt: new Date(base + 3),
        updatedAt: new Date(base + 4),
      },
    ])
    await h.fixture.db.insert(postsTable).values({
      id: `${prefix}-micro`,
      slug: `${prefix}-micro`,
      type: 'micro',
      title: `${prefix} micro`,
      content: 'should not be listed as editorial',
      draft: false,
      createdAt: new Date(base + 5),
      updatedAt: new Date(base + 6),
    })
    await h.fixture.db.insert(postCreators).values([
      { postId: `${prefix}-editorial-published`, creatorId: ownerId },
      { postId: `${prefix}-editorial-draft`, creatorId: ownerId },
      { postId: `${prefix}-micro`, creatorId: ownerId },
    ])

    await h.fixture.db.insert(audioTable).values([
      {
        id: `${prefix}-mix-published`,
        slug: `${prefix}-mix-published`,
        title: `${prefix} published mix`,
        description: `${prefix} mix description`,
        content: 'SECRET_MIX_BODY',
        type: 'mix',
        url: 'https://private.example/SECRET_MIX_AUDIO.mp3',
        thumbnailUrl: 'https://private.example/SECRET_MIX_ART.png',
        bannerImageUrl: 'https://private.example/SECRET_MIX_BANNER.png',
        draft: false,
        revision: 2,
        createdAt: new Date(base + 10),
        updatedAt: new Date(base + 11),
      },
      {
        id: `${prefix}-mix-draft`,
        slug: `${prefix}-mix-draft`,
        title: `${prefix} draft mix`,
        content: 'SECRET_MIX_DRAFT_BODY',
        type: 'mix',
        url: 'https://private.example/SECRET_MIX_DRAFT_AUDIO.mp3',
        draft: true,
        revision: 1,
        createdAt: new Date(base + 12),
        updatedAt: new Date(base + 13),
      },
      {
        id: `${prefix}-track`,
        slug: `${prefix}-track`,
        title: `${prefix} track`,
        content: 'SECRET_TRACK_BODY',
        type: 'track',
        url: 'https://private.example/SECRET_TRACK_AUDIO.mp3',
        draft: false,
        revision: 1,
        createdAt: new Date(base + 14),
        updatedAt: new Date(base + 15),
      },
    ])
    await h.fixture.db.insert(audioCreators).values([
      { audioId: `${prefix}-mix-published`, creatorId: ownerId },
      { audioId: `${prefix}-mix-draft`, creatorId: ownerId },
      { audioId: `${prefix}-track`, creatorId: ownerId },
    ])

    await h.fixture.db.insert(showsTable).values([
      {
        id: `${prefix}-show-published`,
        slug: `${prefix}-show-published`,
        title: `${prefix} published show`,
        description: `${prefix} show description`,
        content: 'SECRET_SHOW_BODY',
        thumbnailUrl: 'https://private.example/SECRET_SHOW_ART.png',
        bannerImageUrl: 'https://private.example/SECRET_SHOW_BANNER.png',
        draft: false,
        revision: 3,
        createdAt: new Date(base + 20),
        updatedAt: new Date(base + 21),
      },
      {
        id: `${prefix}-show-draft`,
        slug: `${prefix}-show-draft`,
        title: `${prefix} draft show`,
        content: 'SECRET_SHOW_DRAFT_BODY',
        draft: true,
        revision: 1,
        createdAt: new Date(base + 22),
        updatedAt: new Date(base + 23),
      },
    ])
    await h.fixture.db.insert(showCreators).values([
      { showId: `${prefix}-show-published`, creatorId: ownerId },
      { showId: `${prefix}-show-draft`, creatorId: ownerId },
    ])
  }

  await replaceEntityLabels(h.fixture.db, 'audio', 'owner-mix-published', { tags: ['focus'] })
  await replaceEntityLabels(h.fixture.db, 'post', 'owner-editorial-published', {
    tags: ['editorial-tag'],
  })

  await h.fixture.db.insert(listeningCollectionsTable).values([
    {
      id: 'collection-public-owner',
      userId: 'owner',
      title: 'Owner Public Collection',
      description: 'Owner collection description',
      published: true,
      revision: 1,
      createdAt: 1000,
    },
    {
      id: 'collection-public-other',
      userId: 'other',
      title: 'Other Public Collection',
      description: 'Other collection description',
      published: true,
      revision: 1,
      createdAt: 2000,
    },
    {
      id: 'collection-draft',
      userId: 'owner',
      title: 'Draft Collection',
      description: 'SECRET_DRAFT_COLLECTION',
      published: false,
      revision: 1,
      createdAt: 3000,
    },
  ])
  await h.fixture.db.insert(savedMixesTable).values({
    id: 'private-saved-mix',
    userId: 'owner',
    url: 'https://example.test/private-mix',
    platform: 'spotify',
    title: 'Private Saved Mix',
    notes: 'SECRET_COLLECTION_NOTE',
    status: 'to-listen',
    published: false,
    revision: 1,
    createdAt: 1000,
  })
  await h.fixture.db.insert(listeningMembershipsTable).values({
    collectionId: 'collection-public-owner',
    mixId: 'private-saved-mix',
  })

  return { now }
}

test('management listings are owner scoped, admin capable, paginated and exclude private bodies and media', async () => {
  await using h = await harness()
  await seedContent(h)

  const editorials = decodeResult(
    ManagedEditorialPage,
    await h.call('list_managed_editorials', { limit: 50 }, h.owner.access_token),
  )

  expect(editorials.editorials).toHaveLength(2)

  expect(editorials.editorials.map((item) => item.postId).toSorted()).toEqual([
    'owner-editorial-draft',
    'owner-editorial-published',
  ])

  expect(
    editorials.editorials.find((item) => item.postId === 'owner-editorial-published'),
  ).toMatchObject({
    draft: false,
    tags: ['editorial-tag'],
  })

  expect(JSON.stringify(editorials)).not.toContain('SECRET_EDITORIAL')

  expect(JSON.stringify(editorials)).not.toContain('SECRET_EDITORIAL_BANNER')

  expect(editorials.pagination).toMatchObject({ total: 2, limit: 50, offset: 0, hasMore: false })

  const draftOnly = decodeResult(
    ManagedEditorialPage,
    await h.call('list_managed_editorials', { draft: true }, h.owner.access_token),
  )

  expect(draftOnly.editorials.map((item) => item.postId)).toEqual(['owner-editorial-draft'])

  const queried = decodeResult(
    ManagedEditorialPage,
    await h.call('list_managed_editorials', { query: 'draft editorial' }, h.owner.access_token),
  )

  expect(queried.editorials.map((item) => item.postId)).toEqual(['owner-editorial-draft'])

  const page = decodeResult(
    ManagedEditorialPage,
    await h.call('list_managed_editorials', { limit: 1, offset: 1 }, h.owner.access_token),
  )

  expect(page.editorials).toHaveLength(1)

  expect(page.pagination).toMatchObject({ total: 2, limit: 1, offset: 1, hasMore: false })

  const mixes = decodeResult(
    ManagedMixPage,
    await h.call('list_managed_mixes', { limit: 50 }, h.owner.access_token),
  )

  expect(mixes.mixes).toHaveLength(2)

  expect(mixes.mixes.map((item) => item.mixId).toSorted()).toEqual([
    'owner-mix-draft',
    'owner-mix-published',
  ])

  expect(JSON.stringify(mixes)).not.toContain('SECRET_MIX')

  expect(JSON.stringify(mixes)).not.toContain('SECRET_MIX_AUDIO')

  expect(mixes.pagination).toMatchObject({ total: 2, hasMore: false })

  const taggedMix = decodeResult(
    ManagedMixPage,
    await h.call('list_managed_mixes', { tag: 'focus' }, h.owner.access_token),
  )

  expect(taggedMix.mixes.map((item) => item.mixId)).toEqual(['owner-mix-published'])

  const shows = decodeResult(
    ManagedShowPage,
    await h.call('list_managed_shows', { limit: 50 }, h.owner.access_token),
  )

  expect(shows.shows).toHaveLength(2)

  expect(shows.shows.map((item) => item.showId).toSorted()).toEqual([
    'owner-show-draft',
    'owner-show-published',
  ])

  expect(JSON.stringify(shows)).not.toContain('SECRET_SHOW')

  expect(shows.pagination).toMatchObject({ total: 2, hasMore: false })

  const otherEditorials = decodeResult(
    ManagedEditorialPage,
    await h.call('list_managed_editorials', {}, h.other.access_token),
  )

  expect(otherEditorials.editorials.map((item) => item.postId).toSorted()).toEqual([
    'other-editorial-draft',
    'other-editorial-published',
  ])

  await h.fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

  const adminEditorials = decodeResult(
    ManagedEditorialPage,
    await h.call('list_managed_editorials', { limit: 50 }, h.owner.access_token),
  )

  expect(adminEditorials.editorials).toHaveLength(4)

  expect(adminEditorials.pagination.total).toBe(4)

  const adminMixes = decodeResult(
    ManagedMixPage,
    await h.call('list_managed_mixes', { limit: 50 }, h.owner.access_token),
  )

  expect(adminMixes.mixes).toHaveLength(4)

  const adminShows = decodeResult(
    ManagedShowPage,
    await h.call('list_managed_shows', { limit: 50 }, h.owner.access_token),
  )

  expect(adminShows.shows).toHaveLength(4)
})

test('public reads match visibility predicates, omit private fields and enforce independent scopes', async () => {
  await using h = await harness()

  const { now } = await seedLabels(h)
  await seedReleases(h, now)
  await seedContent(h)

  expect((await h.list(h.reader.access_token)).toSorted()).toEqual([
    'get_public_release',
    'list_public_audio',
    'list_public_collections',
    'list_public_shows',
  ])

  expect((await h.list(h.creatorOnly.access_token)).toSorted()).toEqual([
    'list_managed_editorials',
    'list_managed_mixes',
    'list_managed_shows',
  ])

  expect(await h.list(h.both.access_token)).toHaveLength(7)

  expect(errorText(await h.call('list_public_shows', {}, h.creatorOnly.access_token))).toContain(
    'access_denied',
  )

  expect(
    errorText(await h.call('list_managed_editorials', {}, h.contentOnly.access_token)),
  ).toContain('access_denied')

  const shows = decodeResult(
    PublicShowPage,
    await h.call('list_public_shows', { limit: 50 }, h.reader.access_token),
  )

  expect(shows.shows.map((item) => item.showId).toSorted()).toEqual([
    'other-show-published',
    'owner-show-published',
  ])

  expect(JSON.stringify(shows)).not.toContain('SECRET_SHOW')

  const firstShow = decodeResult(
    PublicShowPage,
    await h.call('list_public_shows', { limit: 1 }, h.reader.access_token),
  )

  expect(firstShow.shows).toHaveLength(1)

  expect(firstShow.pagination).toMatchObject({ total: 2, limit: 1, offset: 0, hasMore: true })

  const audio = decodeResult(
    PublicAudioPage,
    await h.call('list_public_audio', { type: 'mix', limit: 50 }, h.reader.access_token),
  )

  expect(audio.audio).toHaveLength(2)

  expect(audio.audio.map((item) => item.audioId).toSorted()).toEqual([
    'other-mix-published',
    'owner-mix-published',
  ])

  expect(JSON.stringify(audio)).not.toContain('SECRET_MIX')

  const taggedAudio = decodeResult(
    PublicAudioPage,
    await h.call('list_public_audio', { type: 'mix', tag: 'focus' }, h.reader.access_token),
  )

  expect(taggedAudio.audio.map((item) => item.audioId)).toEqual(['owner-mix-published'])

  const tracks = decodeResult(
    PublicAudioPage,
    await h.call('list_public_audio', { type: 'track' }, h.reader.access_token),
  )

  expect(tracks.audio.map((item) => item.audioId).toSorted()).toEqual([
    'other-track',
    'owner-track',
  ])

  const collections = decodeResult(
    PublicCollectionPage,
    await h.call('list_public_collections', { limit: 50 }, h.reader.access_token),
  )

  expect(collections.collections.map((item) => item.collectionId)).toEqual([
    'collection-public-other',
    'collection-public-owner',
  ])

  expect(JSON.stringify(collections)).not.toContain('SECRET_COLLECTION_NOTE')

  expect(JSON.stringify(collections)).not.toContain('SECRET_DRAFT_COLLECTION')

  const collectionPage = decodeResult(
    PublicCollectionPage,
    await h.call('list_public_collections', { limit: 1 }, h.reader.access_token),
  )

  expect(collectionPage.collections).toHaveLength(1)

  expect(collectionPage.pagination).toMatchObject({ total: 2, limit: 1, offset: 0, hasMore: true })

  const sharedPage = await Effect.runPromise(
    publicListeningCollectionsPage({ limit: 1, offset: 1 }).pipe(
      Effect.provideService(Database, h.fixture.db),
    ),
  )

  expect(sharedPage.collections).toMatchObject([
    {
      id: 'collection-public-owner',
      title: 'Owner Public Collection',
      ownerName: 'owner',
    },
  ])
  expect(sharedPage.pagination).toMatchObject({
    total: 2,
    limit: 1,
    offset: 1,
    hasMore: false,
  })

  const release = decodeResult(
    PublicReleaseResult,
    await h.call('get_public_release', { slug: 'public-release' }, h.reader.access_token),
  )

  expect(release.release).toMatchObject({
    releaseId: 'release-public',
    slug: 'public-release',
    title: 'Public Release',
    description: 'Public description',
    tags: ['ambient'],
    labelId: 'release-label-published',
    streamingLinks: [{ platform: 'Spotify', url: 'https://open.spotify.com/album/public' }],
  })

  expect(JSON.stringify(release)).not.toContain('SECRET_RELEASE')

  expect(JSON.stringify(release)).not.toContain('SECRET_RELEASE_ART')

  for (const slug of ['draft-release', 'future-release', 'missing-release']) {
    expect(
      errorText(await h.call('get_public_release', { slug }, h.reader.access_token)),
    ).toContain('not_found')
  }
})

test('bounded list queries use SQL pagination without search workarounds', async () => {
  const queries: Array<string> = []
  await using h = await harness(queries)

  const { now } = await seedLabels(h)
  await seedReleases(h, now)
  await seedContent(h)

  queries.length = 0

  const collectionPage = decodeResult(
    PublicCollectionPage,
    await h.call('list_public_collections', { limit: 1, offset: 1 }, h.reader.access_token),
  )

  expect(collectionPage.pagination).toMatchObject({ limit: 1, offset: 1, hasMore: false })

  const collectionQueries = queries.filter((query) =>
    query.toLowerCase().includes('listening_collections'),
  )

  expect(collectionQueries).toHaveLength(2)

  expect(
    collectionQueries.some(
      (query) => query.toLowerCase().includes('limit') && query.toLowerCase().includes('offset'),
    ),
  ).toBe(true)

  queries.length = 0
  await h.call('list_public_shows', { limit: 1, offset: 1 }, h.reader.access_token)

  expect(
    queries.some(
      (query) =>
        query.toLowerCase().includes('shows') &&
        query.toLowerCase().includes('limit') &&
        query.toLowerCase().includes('offset'),
    ),
  ).toBe(true)

  queries.length = 0
  await h.call('list_public_audio', { limit: 1, offset: 1 }, h.reader.access_token)

  expect(
    queries.some(
      (query) =>
        query.toLowerCase().includes('audio') &&
        query.toLowerCase().includes('limit') &&
        query.toLowerCase().includes('offset'),
    ),
  ).toBe(true)

  queries.length = 0
  await h.call('list_managed_editorials', { limit: 1, offset: 1 }, h.creatorOnly.access_token)

  expect(
    queries.some(
      (query) =>
        query.toLowerCase().includes('posts') &&
        query.toLowerCase().includes('limit') &&
        query.toLowerCase().includes('offset'),
    ),
  ).toBe(true)

  expect(queries.some((query) => /\blike\b/i.test(query))).toBe(false)

  queries.length = 0
  await h.call('list_managed_mixes', { limit: 1, offset: 1 }, h.creatorOnly.access_token)

  expect(
    queries.some(
      (query) =>
        query.toLowerCase().includes('audio') &&
        query.toLowerCase().includes('limit') &&
        query.toLowerCase().includes('offset'),
    ),
  ).toBe(true)

  queries.length = 0
  await h.call('list_managed_shows', { limit: 1, offset: 1 }, h.creatorOnly.access_token)

  expect(
    queries.some(
      (query) =>
        query.toLowerCase().includes('shows') &&
        query.toLowerCase().includes('limit') &&
        query.toLowerCase().includes('offset'),
    ),
  ).toBe(true)
})
