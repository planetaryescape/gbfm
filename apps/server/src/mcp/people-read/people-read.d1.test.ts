import { McpPrincipal } from '@gbfm/core/editorial-mcp'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Effect, Layer, Schema } from 'effect'
import { HttpRouter, HttpServer, HttpServerRequest } from 'effect/http'
import { beforeAll, expect, test } from 'vitest'

import { audioArtists, audioCreators, audioTable } from '@/db/audio.schema'
import { user, userSocialLinks } from '@/db/auth.schema'
import * as tables from '@/db/exports'
import { Database } from '@/db/layer'
import { musicArtistsTable } from '@/db/music-entity.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { ProfileService, ProfileServiceLayer } from '@/services/profile.service'
import { UserService, UserServiceLayer } from '@/services/user.service'
import { db, d1 } from '@/test/database'
import { withTestLayer } from '@/test/effect'

import { McpActor } from '../authorization'
import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { makeMcpLayer } from '../server'
import {
  GetPublicProfileDetailsResult,
  ListPublicDjsResult,
  SearchCreatorsResult,
} from './contracts'
import { PeopleReadServiceLayer } from './service'
import { PeopleReadHandlersLive, PeopleReadToolkit } from './toolkit'

const queries: Array<string> = []

const recordedDb = drizzle(d1, {
  schema: tables,
  logger: { logQuery: (query) => queries.push(query) },
})

const database = Layer.succeed(Database, recordedDb)

const config = Schema.decodeUnknownSync(EditorialMcpSettings)({
  readScope: 'posts:read',
  environment: 'test',
  resourceUrl: 'https://api.example.test/mcp',
  frontendUrl: 'https://example.test',
})

const app = HttpRouter.toWebHandler(
  makeMcpLayer([], PeopleReadToolkit).pipe(
    Layer.provide(PeopleReadHandlersLive),
    Layer.provide(PeopleReadServiceLayer),
    Layer.provide(UserServiceLayer.pipe(Layer.provide(database))),
    Layer.provide(ProfileServiceLayer.pipe(Layer.provide(database))),
    Layer.provide(database),
    Layer.provide(Layer.succeed(EditorialMcpConfig, config)),
    Layer.provide(HttpServer.layerServices),
  ),
  {
    disableLogger: true,
    middleware: (effect) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest

        const principal = yield* Schema.decodeUnknownEffect(McpPrincipal)({
          userId: request.headers['x-test-user'] ?? 'actor-listener',
          clientId: 'people-read-test-client',
          scopes: (request.headers['x-test-scope'] ?? 'content:read').split(','),
        })

        return yield* effect.pipe(Effect.provideService(McpActor, principal))
      }),
  },
)

const ToolResult = Schema.Struct({
  isError: Schema.optionalKey(Schema.Boolean),
  structuredContent: Schema.optionalKey(Schema.Unknown),
  content: Schema.Array(
    Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
  ),
})

const Envelope = Schema.Struct({
  result: Schema.optionalKey(ToolResult),
  error: Schema.optionalKey(Schema.Unknown),
})

type Envelope = typeof Envelope.Type

const call = async (
  name: string,
  args: Schema.Json,
  options: { readonly user?: string; readonly scope?: string } = {},
): Promise<Envelope> => {
  const response = await app.handler(
    new Request('https://api.example.test/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28',
        'mcp-method': 'tools/call',
        'mcp-name': name,
        'x-test-user': options.user ?? 'actor-listener',
        'x-test-scope': options.scope ?? 'content:read',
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

  expect(response.status).toBe(200)
  const body = await response.text()

  const payload =
    body.startsWith('event:') || body.startsWith('data:')
      ? body
          .split('\n')
          .find((line) => line.startsWith('data:'))
          ?.slice(5)
      : body

  if (!payload) throw new Error('Missing MCP response')

  return Schema.decodeUnknownSync(Envelope)(JSON.parse(payload))
}

const expectFailure = (envelope: Envelope, code?: string) => {
  const serialized = JSON.stringify(envelope)
  expect(envelope.error !== undefined || envelope.result?.isError === true).toBe(true)

  if (code) expect(serialized).toContain(code)
}

beforeAll(async () => {
  const userRows: Array<typeof user.$inferInsert> = [
    {
      id: 'actor-listener',
      name: 'Actor Listener',
      username: 'actor-listener',
      email: 'actor-listener@secret.test',
      role: 'user',
    },
    {
      id: 'actor-creator',
      name: 'Actor Creator',
      username: 'actor-creator',
      email: 'actor-creator@secret.test',
      role: 'creator',
      image: 'https://img.test/actor.png',
    },
    {
      id: 'owner',
      name: 'Owner Creator',
      username: 'owner',
      email: 'owner@secret.test',
      role: 'creator',
      image: 'https://img.test/owner.png',
      bio: 'Owner bio',
    },
    {
      id: 'other-owner',
      name: 'Other Creator',
      username: 'other-owner',
      email: 'other@secret.test',
      role: 'creator',
      image: 'https://img.test/other.png',
      bio: 'Other bio',
    },
    {
      id: 'coauthor',
      name: 'Alpha Coauthor',
      username: 'coauthor',
      email: 'alpha@secret.test',
      role: 'creator',
      image: 'https://img.test/coauthor.png',
    },
    {
      id: 'admin-search',
      name: 'Admin Search',
      username: 'admin-search',
      email: 'admin@secret.test',
      role: 'admin',
      image: 'https://img.test/admin.png',
    },
    {
      id: 'banned-creator',
      name: 'Banned Creator',
      username: 'banned-creator',
      email: 'banned@secret.test',
      role: 'creator',
      banned: true,
      banReason: 'SECRET ban reason',
    },
    {
      id: 'draft-only',
      name: 'Draft Only',
      username: 'draft-only',
      email: 'draft-only@secret.test',
      role: 'creator',
    },
    {
      id: 'slug-owner',
      name: 'The Ensemble User',
      username: 'the-ensemble',
      email: 'slug-owner@secret.test',
      role: 'creator',
    },
    {
      id: 'banned-collision',
      name: 'Banned Collision',
      username: 'collision',
      email: 'collision@secret.test',
      role: 'user',
      banned: true,
      banReason: 'SECRET collision ban',
    },
    {
      id: 'percent-user',
      name: 'Percent % Person',
      username: 'percent-user',
      email: 'percent@secret.test',
      role: 'creator',
    },
    {
      id: 'underscore-user',
      name: 'Under_score Person',
      username: 'hyphen-person',
      email: 'underscore@secret.test',
      role: 'creator',
    },
    {
      id: 'many-links',
      name: 'Many Links',
      username: 'many-links',
      email: 'many@secret.test',
      role: 'user',
    },
    {
      id: 'mixed-links',
      name: 'Mixed Links',
      username: 'mixed-links',
      email: 'mixed@secret.test',
      role: 'user',
    },
    {
      id: 'fifty-links',
      name: 'Fifty Links',
      username: 'fifty-links',
      email: 'fifty@secret.test',
      role: 'user',
    },
  ]

  for (let index = 0; index < userRows.length; index += 4)
    await db.insert(user).values(userRows.slice(index, index + 4))

  const artistRows: Array<typeof musicArtistsTable.$inferInsert> = [
    {
      id: 'artist-public',
      name: 'Artist Public',
      slug: 'artist-public',
      bio: 'Artist bio',
      imageUrl: 'https://img.test/artist.png',
      publishedAt: new Date(1000),
    },
    {
      id: 'artist-draft-only',
      name: 'Artist Draft Only',
      slug: 'artist-draft-only',
      imageUrl: 'https://img.test/artist-draft.png',
      publishedAt: new Date(1000),
    },
    {
      id: 'artist-unpublished',
      name: 'Artist Unpublished',
      slug: 'artist-unpublished',
      publishedAt: null,
    },
    {
      id: 'artist-no-mix',
      name: 'Artist No Mix',
      slug: 'artist-no-mix',
      publishedAt: new Date(1000),
    },
    {
      id: 'artist-duplicate',
      name: 'The Ensemble Artist',
      slug: 'the-ensemble',
      publishedAt: new Date(1000),
    },
    {
      id: 'artist-collision',
      name: 'Artist Collision',
      slug: 'collision',
      publishedAt: new Date(1000),
    },
  ]

  await db.insert(musicArtistsTable).values(artistRows)

  const showRows: Array<typeof showsTable.$inferInsert> = [
    {
      id: 'owner-show-a',
      title: 'Owner Show A',
      slug: 'owner-show-a',
      content: 'SECRET SHOW A BODY',
      thumbnailUrl: 'https://img.test/show-a.png',
      createdAt: new Date(1000),
    },
    {
      id: 'owner-show-b',
      title: 'Owner Show B',
      slug: 'owner-show-b',
      content: 'SECRET SHOW B BODY',
      createdAt: new Date(2000),
    },
    {
      id: 'owner-show-draft',
      title: 'SECRET DRAFT SHOW',
      slug: 'owner-show-draft',
      content: 'SECRET DRAFT SHOW BODY',
      thumbnailUrl: 'https://secret.test/draft-show.png',
      draft: true,
      createdAt: new Date(3000),
    },
    {
      id: 'other-show',
      title: 'Other Show',
      slug: 'other-show',
      content: 'SECRET OTHER SHOW',
      createdAt: new Date(1000),
    },
  ]

  await db.insert(showsTable).values(showRows)

  const postRows: Array<typeof postsTable.$inferInsert> = [
    {
      id: 'owner-editorial-a',
      title: 'Owner Editorial A',
      slug: 'owner-editorial-a',
      type: 'post',
      description: 'Editorial A description',
      thumbnailUrl: 'https://img.test/editorial-a.png',
      content: 'SECRET EDITORIAL BODY A',
      createdAt: new Date(1000),
    },
    {
      id: 'owner-editorial-b',
      title: 'Owner Editorial B',
      slug: 'owner-editorial-b',
      type: 'post',
      content: 'SECRET EDITORIAL BODY B',
      createdAt: new Date(2000),
    },
    {
      id: 'owner-editorial-draft',
      title: 'SECRET DRAFT EDITORIAL',
      slug: 'owner-editorial-draft',
      type: 'post',
      content: 'SECRET DRAFT EDITORIAL BODY',
      draft: true,
      createdAt: new Date(3000),
    },
    {
      id: 'other-editorial',
      title: 'Other Editorial',
      slug: 'other-editorial',
      type: 'post',
      content: 'SECRET OTHER EDITORIAL',
      createdAt: new Date(1000),
    },
    {
      id: 'owner-tweet-a',
      title: null,
      slug: 'owner-tweet-a',
      type: 'micro',
      content: 'SECRET TWEET A BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'owner-tweet-b',
      title: 'Owner Tweet B',
      slug: 'owner-tweet-b',
      type: 'micro',
      content: 'SECRET TWEET B BODY',
      createdAt: new Date(2000),
    },
    {
      id: 'owner-tweet-draft',
      title: 'SECRET DRAFT TWEET',
      slug: 'owner-tweet-draft',
      type: 'micro',
      content: 'SECRET DRAFT TWEET BODY',
      draft: true,
      createdAt: new Date(3000),
    },
    {
      id: 'other-tweet',
      title: 'Other Tweet',
      slug: 'other-tweet',
      type: 'micro',
      content: 'SECRET OTHER TWEET',
      createdAt: new Date(1000),
    },
  ]

  for (let index = 0; index < postRows.length; index += 4)
    await db.insert(postsTable).values(postRows.slice(index, index + 4))

  const audioRows: Array<typeof audioTable.$inferInsert> = [
    {
      id: 'owner-mix-a',
      title: 'Owner Mix A',
      slug: 'owner-mix-a',
      type: 'mix',
      url: 'https://media.secret.test/owner-a.mp3',
      content: 'SECRET OWNER MIX A BODY',
      showId: 'owner-show-a',
      createdAt: new Date(1000),
    },
    {
      id: 'owner-mix-b',
      title: 'Owner Mix B',
      slug: 'owner-mix-b',
      type: 'mix',
      url: 'https://media.secret.test/owner-b.mp3',
      content: 'SECRET OWNER MIX B BODY',
      thumbnailUrl: 'https://img.test/owner-mix-b.png',
      createdAt: new Date(2000),
    },
    {
      id: 'owner-mix-c',
      title: 'Owner Mix C',
      slug: 'owner-mix-c',
      type: 'mix',
      url: 'https://media.secret.test/owner-c.mp3',
      content: 'SECRET OWNER MIX C BODY',
      showId: 'owner-show-draft',
      createdAt: new Date(3000),
    },
    {
      id: 'owner-mix-draft',
      title: 'SECRET DRAFT MIX',
      slug: 'owner-mix-draft',
      type: 'mix',
      url: 'https://media.secret.test/owner-draft.mp3',
      content: 'SECRET OWNER DRAFT MIX BODY',
      draft: true,
      createdAt: new Date(4000),
    },
    {
      id: 'artist-mix-public',
      title: 'Artist Public Mix',
      slug: 'artist-mix-public',
      type: 'mix',
      url: 'https://media.secret.test/artist-public.mp3',
      content: 'SECRET ARTIST PUBLIC MIX BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'artist-mix-draft',
      title: 'SECRET ARTIST DRAFT MIX',
      slug: 'artist-mix-draft',
      type: 'mix',
      url: 'https://media.secret.test/artist-draft.mp3',
      content: 'SECRET ARTIST DRAFT MIX BODY',
      draft: true,
      createdAt: new Date(1000),
    },
    {
      id: 'artist-mix-unpublished',
      title: 'Artist Unpublished Mix',
      slug: 'artist-mix-unpublished',
      type: 'mix',
      url: 'https://media.secret.test/artist-unpublished.mp3',
      content: 'SECRET ARTIST UNPUBLISHED MIX BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'artist-mix-duplicate',
      title: 'Artist Duplicate Mix',
      slug: 'artist-mix-duplicate',
      type: 'mix',
      url: 'https://media.secret.test/artist-duplicate.mp3',
      content: 'SECRET ARTIST DUPLICATE MIX BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'artist-mix-collision',
      title: 'Artist Collision Mix',
      slug: 'artist-mix-collision',
      type: 'mix',
      url: 'https://media.secret.test/artist-collision.mp3',
      content: 'SECRET ARTIST COLLISION MIX BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'other-mix',
      title: 'Other Mix',
      slug: 'other-mix',
      type: 'mix',
      url: 'https://media.secret.test/other.mp3',
      content: 'SECRET OTHER MIX BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'banned-mix',
      title: 'Banned Mix',
      slug: 'banned-mix',
      type: 'mix',
      url: 'https://media.secret.test/banned.mp3',
      content: 'SECRET BANNED MIX BODY',
      createdAt: new Date(1000),
    },
    {
      id: 'draft-only-mix',
      title: 'SECRET DRAFT ONLY MIX',
      slug: 'draft-only-mix',
      type: 'mix',
      url: 'https://media.secret.test/draft-only.mp3',
      content: 'SECRET DRAFT ONLY BODY',
      draft: true,
      createdAt: new Date(1000),
    },
    {
      id: 'slug-owner-mix',
      title: 'Slug Owner Mix',
      slug: 'slug-owner-mix',
      type: 'mix',
      url: 'https://media.secret.test/slug-owner.mp3',
      content: 'SECRET SLUG OWNER BODY',
      createdAt: new Date(1000),
    },
  ]

  for (let index = 0; index < audioRows.length; index += 4)
    await db.insert(audioTable).values(audioRows.slice(index, index + 4))

  const audioCreatorRows: Array<typeof audioCreators.$inferInsert> = [
    { audioId: 'owner-mix-a', creatorId: 'owner' },
    { audioId: 'owner-mix-b', creatorId: 'owner' },
    { audioId: 'owner-mix-c', creatorId: 'owner' },
    { audioId: 'owner-mix-draft', creatorId: 'owner' },
    { audioId: 'artist-mix-public', creatorId: 'owner' },
    { audioId: 'artist-mix-draft', creatorId: 'actor-creator' },
    { audioId: 'artist-mix-unpublished', creatorId: 'actor-creator' },
    { audioId: 'artist-mix-duplicate', creatorId: 'actor-creator' },
    { audioId: 'artist-mix-collision', creatorId: 'actor-creator' },
    { audioId: 'other-mix', creatorId: 'other-owner' },
    { audioId: 'banned-mix', creatorId: 'banned-creator' },
    { audioId: 'draft-only-mix', creatorId: 'draft-only' },
    { audioId: 'slug-owner-mix', creatorId: 'slug-owner' },
  ]

  await db.insert(audioCreators).values(audioCreatorRows)

  const audioArtistRows: Array<typeof audioArtists.$inferInsert> = [
    { audioId: 'artist-mix-public', artistId: 'artist-public', position: 0 },
    { audioId: 'artist-mix-draft', artistId: 'artist-draft-only', position: 0 },
    { audioId: 'artist-mix-draft', artistId: 'artist-public', position: 1 },
    { audioId: 'artist-mix-unpublished', artistId: 'artist-unpublished', position: 0 },
    { audioId: 'artist-mix-duplicate', artistId: 'artist-duplicate', position: 0 },
    { audioId: 'artist-mix-collision', artistId: 'artist-collision', position: 0 },
  ]

  await db.insert(audioArtists).values(audioArtistRows)

  const showCreatorRows: Array<typeof showCreators.$inferInsert> = [
    { showId: 'owner-show-a', creatorId: 'owner' },
    { showId: 'owner-show-b', creatorId: 'owner' },
    { showId: 'owner-show-draft', creatorId: 'owner' },
    { showId: 'other-show', creatorId: 'other-owner' },
  ]

  await db.insert(showCreators).values(showCreatorRows)

  const postCreatorRows: Array<typeof postCreators.$inferInsert> = [
    { postId: 'owner-editorial-a', creatorId: 'owner' },
    { postId: 'owner-editorial-b', creatorId: 'owner' },
    { postId: 'owner-editorial-draft', creatorId: 'owner' },
    { postId: 'other-editorial', creatorId: 'other-owner' },
    { postId: 'owner-tweet-a', creatorId: 'owner' },
    { postId: 'owner-tweet-b', creatorId: 'owner' },
    { postId: 'owner-tweet-draft', creatorId: 'owner' },
    { postId: 'other-tweet', creatorId: 'other-owner' },
  ]

  await db.insert(postCreators).values(postCreatorRows)

  const socialLinkRows: Array<typeof userSocialLinks.$inferInsert> = [
    {
      userId: 'owner',
      platform: 'twitter',
      url: 'https://twitter.test/owner',
      position: 1,
    },
    {
      userId: 'owner',
      platform: 'bandcamp',
      url: 'https://owner.bandcamp.test/album',
      position: 0,
    },
    {
      userId: 'owner',
      platform: 'unknown',
      url: 'https://unknown.test/owner',
      position: 2,
    },
    {
      userId: 'other-owner',
      platform: 'instagram',
      url: 'https://instagram.test/other',
      position: 0,
    },
  ]

  await db.insert(userSocialLinks).values(socialLinkRows)

  const manyLinkRows: Array<typeof userSocialLinks.$inferInsert> = Array.from(
    { length: 51 },
    (_, position) => ({
      userId: 'many-links',
      platform: 'bandcamp',
      url: `https://links.test/${position}`,
      position,
    }),
  )

  for (let index = 0; index < manyLinkRows.length; index += 8)
    await db.insert(userSocialLinks).values(manyLinkRows.slice(index, index + 8))

  const mixedLinkRows: Array<typeof userSocialLinks.$inferInsert> = Array.from(
    { length: 53 },
    (_, position) => {
      const invalid = position === 0 || position === 10

      return {
        userId: 'mixed-links',
        platform: invalid ? 'unknown' : 'bandcamp',
        url: invalid
          ? `https://invalid.test/mixed-${position}`
          : `https://links.test/mixed-${position}`,
        position,
      }
    },
  )

  for (let index = 0; index < mixedLinkRows.length; index += 8)
    await db.insert(userSocialLinks).values(mixedLinkRows.slice(index, index + 8))

  const fiftyLinkRows: Array<typeof userSocialLinks.$inferInsert> = Array.from(
    { length: 51 },
    (_, position) => ({
      userId: 'fifty-links',
      platform: position === 0 ? 'unknown' : 'bandcamp',
      url: position === 0 ? 'https://invalid.test/fifty-0' : `https://links.test/fifty-${position}`,
      position,
    }),
  )

  for (let index = 0; index < fiftyLinkRows.length; index += 8)
    await db.insert(userSocialLinks).values(fiftyLinkRows.slice(index, index + 8))
})

test('public DJ directory preserves existing predicates, deduplicates identities and pages deterministically', async () => {
  const expectedIds = [
    'owner',
    'artist-collision',
    'artist-public',
    'other-owner',
    'slug-owner',
    'artist-draft-only',
  ]

  const all = Schema.decodeUnknownSync(ListPublicDjsResult)(
    (await call('list_public_djs', { limit: 20, offset: 0 })).result?.structuredContent,
  )

  expect(all.djs.map(({ id }) => id)).toEqual(expectedIds)
  expect(all.djs.find(({ id }) => id === 'owner')).toMatchObject({
    kind: 'user',
    name: 'Owner Creator',
    username: 'owner',
    image: 'https://img.test/owner.png',
    bio: 'Owner bio',
    mixCount: 3,
  })
  expect(all.djs.find(({ id }) => id === 'artist-public')).toMatchObject({
    kind: 'artist',
    name: 'Artist Public',
    username: 'artist-public',
    image: 'https://img.test/artist.png',
    bio: 'Artist bio',
    mixCount: 1,
  })
  expect(all.djs.find(({ id }) => id === 'artist-draft-only')?.mixCount).toBe(0)
  expect(all.djs.some(({ id }) => id === 'artist-duplicate')).toBe(false)
  expect(all.djs.some(({ id }) => id === 'banned-creator')).toBe(false)
  expect(all.djs.some(({ id }) => id === 'draft-only')).toBe(false)
  expect(all.pagination).toEqual({ limit: 20, offset: 0, hasMore: false })
  expect(JSON.stringify(all)).not.toMatch(
    /@secret\.test|SECRET|"email"|"role"|"banned"|banReason|session|token/,
  )

  const collected: Array<string> = []

  for (const offset of [0, 2, 4]) {
    const page = Schema.decodeUnknownSync(ListPublicDjsResult)(
      (await call('list_public_djs', { limit: 2, offset })).result?.structuredContent,
    )

    collected.push(...page.djs.map(({ id }) => id))
    expect(page.pagination).toEqual({ limit: 2, offset, hasMore: offset < 4 })
  }

  expect(collected).toEqual(expectedIds)

  const empty = Schema.decodeUnknownSync(ListPublicDjsResult)(
    (await call('list_public_djs', { limit: 2, offset: 100 })).result?.structuredContent,
  )

  expect(empty.djs).toEqual([])
  expect(empty.pagination).toEqual({ limit: 2, offset: 100, hasMore: false })
})

test('creator co-author search projects only approved fields, excludes banned accounts and pages deterministically', async () => {
  const options = { user: 'actor-creator', scope: 'creator:read' }

  const page = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: 'CREATOR', limit: 2, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(page.creators.map(({ userId }) => userId)).toEqual(['actor-creator', 'other-owner'])
  expect(page.creators[0]).toEqual({
    userId: 'actor-creator',
    displayName: 'Actor Creator',
    username: 'actor-creator',
    image: 'https://img.test/actor.png',
  })
  expect(page.pagination).toEqual({ limit: 2, offset: 0, hasMore: true })
  expect(JSON.stringify(page)).not.toMatch(
    /@secret\.test|SECRET|"email"|"role"|"banned"|banReason|session|token|password/,
  )

  const second = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: 'creator', limit: 2, offset: 2 }, options)).result
      ?.structuredContent,
  )

  expect(second.creators.map(({ userId }) => userId)).toEqual(['owner'])
  expect(second.pagination).toEqual({ limit: 2, offset: 2, hasMore: false })

  const admin = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: 'admin', limit: 10, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(admin.creators).toEqual([
    {
      userId: 'admin-search',
      displayName: 'Admin Search',
      username: 'admin-search',
      image: 'https://img.test/admin.png',
    },
  ])
  expect(JSON.stringify(admin)).not.toMatch(
    /"role"|"email"|@secret\.test|SECRET|"banned"|banReason/,
  )

  const banned = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: 'banned', limit: 10, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(banned.creators).toEqual([])

  const byUsername = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: 'the-ensemble', limit: 10, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(byUsername.creators.map(({ userId }) => userId)).toEqual(['slug-owner'])

  const percent = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: '%', limit: 10, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(percent.creators.map(({ userId }) => userId)).toEqual(['percent-user'])
  expect(percent.creators[0]?.displayName).toBe('Percent % Person')
  expect(percent.pagination.hasMore).toBe(false)

  const underscore = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: '_', limit: 10, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(underscore.creators.map(({ userId }) => userId)).toEqual(['underscore-user'])
  expect(underscore.creators[0]?.displayName).toBe('Under_score Person')
  expect(underscore.pagination.hasMore).toBe(false)

  const literalSequence = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: '%%', limit: 10, offset: 0 }, options)).result
      ?.structuredContent,
  )

  expect(literalSequence.creators).toEqual([])
})

test('hydrated profile returns social links and bounded public content without private or sensitive fields', async () => {
  const first = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'owner', limit: 1, offset: 0 })).result
      ?.structuredContent,
  )

  expect(first.profile).toMatchObject({
    kind: 'user',
    id: 'owner',
    name: 'Owner Creator',
    username: 'owner',
    image: 'https://img.test/owner.png',
    bio: 'Owner bio',
    socialLinks: [
      {
        platform: 'bandcamp',
        url: 'https://owner.bandcamp.test/album',
        position: 0,
      },
      { platform: 'twitter', url: 'https://twitter.test/owner', position: 1 },
    ],
  })
  expect(Number.isNaN(Date.parse(first.profile.createdAt))).toBe(false)
  expect(first.content).toEqual({
    mixes: [
      {
        id: 'owner-mix-a',
        title: 'Owner Mix A',
        slug: 'owner-mix-a',
        thumbnailUrl: 'https://img.test/show-a.png',
        type: 'mix',
        showId: 'owner-show-a',
      },
    ],
    shows: [
      {
        id: 'owner-show-a',
        title: 'Owner Show A',
        slug: 'owner-show-a',
        thumbnailUrl: 'https://img.test/show-a.png',
      },
    ],
    editorials: [
      {
        id: 'owner-editorial-a',
        title: 'Owner Editorial A',
        slug: 'owner-editorial-a',
        thumbnailUrl: 'https://img.test/editorial-a.png',
        description: 'Editorial A description',
        createdAt: new Date(1000).toISOString(),
      },
    ],
    tweets: [
      {
        id: 'owner-tweet-a',
        title: null,
        slug: 'owner-tweet-a',
        createdAt: new Date(1000).toISOString(),
      },
    ],
  })
  expect(first.pagination).toEqual({
    limit: 1,
    offset: 0,
    hasMore: { socialLinks: false, mixes: true, shows: true, editorials: true, tweets: true },
  })
  expect(JSON.stringify(first)).not.toMatch(
    /@secret\.test|SECRET|media\.secret\.test|"email"|"role"|"banned"|banReason|session|token/,
  )

  const second = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'owner', limit: 1, offset: 1 })).result
      ?.structuredContent,
  )

  expect(second.content.mixes[0]).toMatchObject({
    id: 'owner-mix-b',
    thumbnailUrl: 'https://img.test/owner-mix-b.png',
    showId: null,
  })
  expect(second.content.shows.map(({ id }) => id)).toEqual(['owner-show-b'])
  expect(second.content.editorials.map(({ id }) => id)).toEqual(['owner-editorial-b'])
  expect(second.content.tweets.map(({ id }) => id)).toEqual(['owner-tweet-b'])
  expect(second.pagination.hasMore).toEqual({
    socialLinks: false,
    mixes: true,
    shows: false,
    editorials: false,
    tweets: false,
  })

  const third = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'owner', limit: 1, offset: 2 })).result
      ?.structuredContent,
  )

  expect(third.content.mixes).toEqual([
    {
      id: 'owner-mix-c',
      title: 'Owner Mix C',
      slug: 'owner-mix-c',
      thumbnailUrl: null,
      type: 'mix',
      showId: null,
    },
  ])
  expect(third.content.shows).toEqual([])
  expect(third.content.editorials).toEqual([])
  expect(third.content.tweets).toEqual([])
  expect(third.pagination.hasMore).toEqual({
    socialLinks: false,
    mixes: false,
    shows: false,
    editorials: false,
    tweets: false,
  })
  expect(JSON.stringify(third)).not.toContain('owner-show-draft')
  expect(JSON.stringify(third)).not.toContain('secret.test')

  const complete = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'owner', limit: 10, offset: 0 })).result
      ?.structuredContent,
  )

  expect(complete.content.mixes.map(({ id }) => id)).toEqual([
    'owner-mix-a',
    'owner-mix-b',
    'owner-mix-c',
  ])
  expect(complete.content.mixes.some(({ id }) => id === 'artist-mix-public')).toBe(false)
  expect(complete.content.mixes.some(({ id }) => id === 'owner-mix-draft')).toBe(false)
  expect(complete.content.shows.map(({ id }) => id)).toEqual(['owner-show-a', 'owner-show-b'])
  expect(complete.content.editorials.map(({ id }) => id)).toEqual([
    'owner-editorial-a',
    'owner-editorial-b',
  ])
  expect(complete.content.tweets.map(({ id }) => id)).toEqual(['owner-tweet-a', 'owner-tweet-b'])
})

test('hydrated profile bounds social links to 50 with explicit truncation state', async () => {
  const page = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'many-links', limit: 1 })).result
      ?.structuredContent,
  )

  expect(page.profile.socialLinks).toHaveLength(50)
  expect(page.profile.socialLinks[0]).toEqual({
    platform: 'bandcamp',
    url: 'https://links.test/0',
    position: 0,
  })
  expect(page.profile.socialLinks[49]).toEqual({
    platform: 'bandcamp',
    url: 'https://links.test/49',
    position: 49,
  })
  expect(page.profile.socialLinks.some(({ position }) => position === 50)).toBe(false)
  expect(page.pagination.hasMore).toEqual({
    socialLinks: true,
    mixes: false,
    shows: false,
    editorials: false,
    tweets: false,
  })
  expect(page.content).toEqual({ mixes: [], shows: [], editorials: [], tweets: [] })
  expect(JSON.stringify(page)).not.toContain('https://links.test/50')
})

test('hydrated profile filters invalid social platforms before applying the 50-link bound', async () => {
  const mixed = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'mixed-links', limit: 1 })).result
      ?.structuredContent,
  )

  expect(mixed.profile.socialLinks).toHaveLength(50)
  expect(mixed.profile.socialLinks[0]).toEqual({
    platform: 'bandcamp',
    url: 'https://links.test/mixed-1',
    position: 1,
  })
  expect(mixed.profile.socialLinks[49]).toEqual({
    platform: 'bandcamp',
    url: 'https://links.test/mixed-51',
    position: 51,
  })
  expect(mixed.profile.socialLinks.map(({ position }) => position)).not.toContain(0)
  expect(mixed.profile.socialLinks.map(({ position }) => position)).not.toContain(10)
  expect(mixed.profile.socialLinks.map(({ position }) => position)).not.toContain(52)
  expect(mixed.pagination.hasMore).toEqual({
    socialLinks: true,
    mixes: false,
    shows: false,
    editorials: false,
    tweets: false,
  })
  expect(JSON.stringify(mixed)).not.toContain('invalid.test')
  expect(JSON.stringify(mixed)).not.toContain('https://links.test/mixed-52')

  const fifty = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'fifty-links', limit: 1 })).result
      ?.structuredContent,
  )

  expect(fifty.profile.socialLinks).toHaveLength(50)
  expect(fifty.profile.socialLinks[0]).toEqual({
    platform: 'bandcamp',
    url: 'https://links.test/fifty-1',
    position: 1,
  })
  expect(fifty.profile.socialLinks[49]).toEqual({
    platform: 'bandcamp',
    url: 'https://links.test/fifty-50',
    position: 50,
  })
  expect(fifty.pagination.hasMore).toEqual({
    socialLinks: false,
    mixes: false,
    shows: false,
    editorials: false,
    tweets: false,
  })
  expect(JSON.stringify(fifty)).not.toContain('invalid.test')
  expect(JSON.stringify(fifty)).not.toContain('fifty-0')
})

test('profile fallback preserves artist-DJ visibility, banned collision denial and missing lookup', async () => {
  const artist = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'artist-public', limit: 1, offset: 0 }))
      .result?.structuredContent,
  )

  expect(artist.profile).toMatchObject({
    kind: 'artist',
    id: 'artist-public',
    name: 'Artist Public',
    username: 'artist-public',
    image: 'https://img.test/artist.png',
    bio: 'Artist bio',
    socialLinks: [],
  })
  expect(artist.content).toEqual({
    mixes: [
      {
        id: 'artist-mix-public',
        title: 'Artist Public Mix',
        slug: 'artist-mix-public',
        thumbnailUrl: null,
        type: 'mix',
        showId: null,
      },
    ],
    shows: [],
    editorials: [],
    tweets: [],
  })
  expect(artist.pagination.hasMore).toEqual({
    socialLinks: false,
    mixes: false,
    shows: false,
    editorials: false,
    tweets: false,
  })
  expect(JSON.stringify(artist)).not.toMatch(/@secret\.test|SECRET|media\.secret\.test/)

  const draftOnly = Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'artist-draft-only', limit: 1 })).result
      ?.structuredContent,
  )

  expect(draftOnly.profile.kind).toBe('artist')
  expect(draftOnly.content.mixes).toEqual([])
  expect(JSON.stringify(draftOnly)).not.toContain('SECRET')

  for (const username of [
    'banned-creator',
    'collision',
    'artist-unpublished',
    'artist-no-mix',
    'missing',
  ])
    expectFailure(await call('get_public_profile_details', { username }), 'not_found')
})

test('legacy directory, search and profile reads preserve existing shape and predicates', async () => {
  const legacyUserLayer = UserServiceLayer.pipe(Layer.provide(database))
  const legacyProfileLayer = ProfileServiceLayer.pipe(Layer.provide(database))

  const legacyDjs = await Effect.runPromise(
    withTestLayer(
      Effect.flatMap(UserService, (service) => service.listDjs()),
      legacyUserLayer,
    ),
  )

  expect(legacyDjs.map(({ id, mixCount }) => ({ id, mixCount }))).toEqual([
    { id: 'owner', mixCount: 3 },
    { id: 'artist-collision', mixCount: 1 },
    { id: 'artist-public', mixCount: 1 },
    { id: 'other-owner', mixCount: 1 },
    { id: 'slug-owner', mixCount: 1 },
    { id: 'artist-draft-only', mixCount: 0 },
  ])
  expect(
    legacyDjs.every(
      (entry) => Object.keys(entry).sort().join(',') === 'bio,id,image,mixCount,name,username',
    ),
  ).toBe(true)

  const legacySearch = await Effect.runPromise(
    withTestLayer(
      Effect.flatMap(UserService, (service) => service.searchUsers('%')),
      legacyUserLayer,
    ),
  )

  expect(legacySearch.length).toBeGreaterThan(1)

  const legacyProfile = await Effect.runPromise(
    withTestLayer(
      Effect.flatMap(ProfileService, (service) => service.getPublicProfile('owner')),
      legacyProfileLayer,
    ),
  )

  expect(legacyProfile.socialLinks).toEqual([
    { platform: 'bandcamp', url: 'https://owner.bandcamp.test/album', position: 0 },
    { platform: 'twitter', url: 'https://twitter.test/owner', position: 1 },
  ])
  expect(legacyProfile.content.mixes.map(({ id }) => id)).toEqual([
    'owner-mix-a',
    'owner-mix-b',
    'owner-mix-c',
  ])
  expect(legacyProfile.content.shows.map(({ id }) => id)).toEqual(['owner-show-a', 'owner-show-b'])
  expect(legacyProfile.content.editorials.map(({ id }) => id)).toEqual([
    'owner-editorial-a',
    'owner-editorial-b',
  ])
  expect(legacyProfile.content.tweets.map(({ id }) => id)).toEqual([
    'owner-tweet-a',
    'owner-tweet-b',
  ])
})

test('every tool enforces declared scope, live role and current account ban', async () => {
  expectFailure(
    await call('list_public_djs', {}, { user: 'actor-listener', scope: 'profile:read' }),
    'access_denied',
  )
  expectFailure(
    await call(
      'get_public_profile_details',
      { username: 'owner' },
      { user: 'actor-listener', scope: 'creator:read' },
    ),
    'access_denied',
  )
  expectFailure(
    await call(
      'search_creators',
      { query: 'creator' },
      { user: 'actor-creator', scope: 'content:read' },
    ),
    'access_denied',
  )
  expectFailure(
    await call(
      'search_creators',
      { query: 'creator' },
      { user: 'actor-listener', scope: 'creator:read' },
    ),
    'access_denied',
  )

  await db.update(user).set({ banned: true }).where(eq(user.id, 'actor-creator'))

  try {
    expectFailure(
      await call(
        'search_creators',
        { query: 'creator' },
        { user: 'actor-creator', scope: 'creator:read' },
      ),
      'access_denied',
    )
  } finally {
    await db.update(user).set({ banned: false }).where(eq(user.id, 'actor-creator'))
  }

  await db.update(user).set({ banned: true }).where(eq(user.id, 'actor-listener'))

  try {
    expectFailure(
      await call('list_public_djs', {}, { user: 'actor-listener', scope: 'content:read' }),
      'access_denied',
    )
    expectFailure(
      await call(
        'get_public_profile_details',
        { username: 'owner' },
        { user: 'actor-listener', scope: 'content:read' },
      ),
      'access_denied',
    )
  } finally {
    await db.update(user).set({ banned: false }).where(eq(user.id, 'actor-listener'))
  }

  const restored = await call(
    'list_public_djs',
    {},
    { user: 'actor-listener', scope: 'content:read' },
  )

  expect(restored.result?.isError).not.toBe(true)
})

test('input bounds reject blank, oversized, out-of-range and excess fields', async () => {
  const options = { user: 'actor-creator', scope: 'creator:read' }

  for (const args of [
    { query: '', limit: 1, offset: 0 },
    { query: '   ', limit: 1, offset: 0 },
    { query: 'x'.repeat(101), limit: 1, offset: 0 },
    { query: 'creator', limit: 0, offset: 0 },
    { query: 'creator', limit: 51, offset: 0 },
    { query: 'creator', limit: 20, offset: 10001 },
    { query: 'creator', extra: true },
  ])
    expectFailure(await call('search_creators', args, options))

  for (const args of [
    { limit: 0, offset: 0 },
    { limit: 51, offset: 0 },
    { limit: 20, offset: 10001 },
    { extra: true },
  ])
    expectFailure(await call('list_public_djs', args))

  for (const args of [
    { username: '' },
    { username: 'x'.repeat(201) },
    { username: 'owner', limit: 0 },
    { username: 'owner', limit: 26 },
    { username: 'owner', offset: 10001 },
    { username: 'owner', extra: true },
  ])
    expectFailure(await call('get_public_profile_details', args))

  const accepted = Schema.decodeUnknownSync(SearchCreatorsResult)(
    (await call('search_creators', { query: 'creator', limit: 50, offset: 10000 }, options)).result
      ?.structuredContent,
  )

  expect(accepted.creators).toEqual([])
})

test('all people-read paths issue read-only SELECT statements', async () => {
  queries.length = 0

  Schema.decodeUnknownSync(ListPublicDjsResult)(
    (await call('list_public_djs', { limit: 2 })).result?.structuredContent,
  )
  Schema.decodeUnknownSync(SearchCreatorsResult)(
    (
      await call(
        'search_creators',
        { query: 'creator', limit: 2 },
        { user: 'actor-creator', scope: 'creator:read' },
      )
    ).result?.structuredContent,
  )
  Schema.decodeUnknownSync(GetPublicProfileDetailsResult)(
    (await call('get_public_profile_details', { username: 'owner', limit: 2 })).result
      ?.structuredContent,
  )

  expect(queries.length).toBeGreaterThan(0)
  expect(queries.every((query) => query.trimStart().toLowerCase().startsWith('select'))).toBe(true)
})
