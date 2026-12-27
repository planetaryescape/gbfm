import { PostId } from '@gbfm/core/editorial-mcp'
import { DraftMusicTarget } from '@gbfm/core/post-music-references'
import { eq } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { editorialOperations } from '@/db/editorial-operation.schema'
import { guardedPostUpdate } from '@/db/guarded-post-update'
import { readEntityLabels, replaceEntityLabels } from '@/db/labels'
import { DatabaseLayer } from '@/db/layer'
import { musicAlbumsTable, musicPlaylistsTable, musicTracksTable } from '@/db/music-entity.schema'
import { oauthAccessToken, oauthClient, oauthResource } from '@/db/oauth.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { entityLabelsTable } from '@/db/tags.schema'
import { makeMcpRoutes } from '@/http/editorial-mcp.routes'
import { AuthLive } from '@/lib/auth'
import { MdxServiceLayer } from '@/lib/mdx'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { RecordingEmailTransportLayer } from '@/services/email-transport.service'
import { PostServiceLayer } from '@/services/post.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { GetPostResult } from '../contracts'
import { loadEditorialSnapshot } from '../editorial-music/snapshot'
import { EditorialMcpSettings, projectPost } from '../model'
import { composeMcpToolkits, EditorialToolkit } from '../server'
import { EditorialAuthoringResult } from './contracts'
import {
  EditorialAuthoringHandlersLive,
  EditorialAuthoringToolkit,
  EditorialMetadataToolkit,
} from './toolkit'

test('metadata-only registration subset omits coauthor mutation', () => {
  expect(Object.keys(EditorialMetadataToolkit.tools).toSorted()).toEqual([
    'set_micro_music',
    'set_published_editorial_tags',
  ])
  expect(Object.keys(EditorialAuthoringToolkit.tools).toSorted()).toEqual([
    'set_editorial_coauthors',
    'set_micro_music',
    'set_published_editorial_tags',
  ])
  expect(EditorialMetadataToolkit).not.toBe(EditorialAuthoringToolkit)
  expect(Object.hasOwn(EditorialMetadataToolkit.tools, 'set_editorial_coauthors')).toBe(false)
})

const scopes = [
  'posts:read',
  'drafts:write',
  'creator:write',
  'micros:publish',
  'catalogue:read',
  'offline_access',
]

const harness = async () => {
  const fixture = await createEditorialOAuthFixture()
  await fixture.register()
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes) })
  fixture.recreateAuth()
  const clientId = await fixture.register(scopes.join(' '))

  const tokenFor = async (actorId: string, granted: ReadonlyArray<string> = scopes) =>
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

  const settings = Schema.decodeUnknownSync(EditorialMcpSettings)({
    readScope: 'posts:read',
    environment: 'test',
    resourceUrl: fixture.config.mcp.resourceUrl,
    frontendUrl: fixture.config.urls.frontend,
  })

  const base = Layer.mergeAll(
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
    MdxServiceLayer,
    UploadAssetServiceLayer,
    UnavailableObjectStoreClientLayer,
  ).pipe(Layer.provideMerge(DatabaseLayer(fixture.db.$client)))

  const email = EmailDeliveryLive.pipe(
    Layer.provide(RecordingEmailTransportLayer),
    Layer.provide(base),
  )

  const services = Layer.mergeAll(
    base,
    PostServiceLayer.pipe(Layer.provide(base)),
    EditorialOAuthLive.pipe(Layer.provide(base)),
    AuthLive.pipe(Layer.provide(email), Layer.provide(base)),
  )

  const app = HttpRouter.toWebHandler(
    makeMcpRoutes(
      composeMcpToolkits(EditorialToolkit, EditorialAuthoringToolkit),
      EditorialAuthoringHandlersLive,
    ).pipe(Layer.provide(services), Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )

  const call = async (
    name: string,
    input: Schema.Json,
    accessToken: Redacted.Redacted = owner.access_token,
    id: number | string = 1,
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
          id,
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

    const text = await response.text()

    return {
      status: response.status,
      text,
      body:
        text.length === 0
          ? null
          : Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text),
    }
  }

  const callWithToken = (
    name: string,
    input: Schema.Json,
    token: Awaited<ReturnType<typeof tokenFor>>,
    id: number | string = 1,
  ) => call(name, input, token.access_token, id)

  const command = (body: Schema.Json) =>
    Schema.decodeUnknownSync(
      Schema.Struct({ result: Schema.Struct({ structuredContent: EditorialAuthoringResult }) }),
    )(body).result.structuredContent

  const errorText = (body: Schema.Json) =>
    Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.Literal(true),
          content: Schema.Array(Schema.Struct({ text: Schema.String })),
        }),
      }),
    )(body).result.content[0]?.text ?? ''

  const readPost = (body: Schema.Json) =>
    Schema.decodeUnknownSync(
      Schema.Struct({ result: Schema.Struct({ structuredContent: GetPostResult }) }),
    )(body).result.structuredContent

  const snapshot = (postId: PostId) => Effect.runPromise(loadEditorialSnapshot(fixture.db, postId))

  const version = async (postId: PostId) =>
    (
      await Effect.runPromise(
        loadEditorialSnapshot(fixture.db, postId).pipe(
          Effect.flatMap((post) => projectPost(post, settings)),
        ),
      )
    ).version

  const seedEditorial = async (
    options: {
      readonly ownerId?: string
      readonly draft?: boolean
      readonly title?: string
      readonly content?: string
      readonly description?: string | null
      readonly tags?: ReadonlyArray<string>
      readonly type?: 'post' | null
      readonly musicEntityType?: string | null
      readonly musicEntityId?: string | null
      readonly thumbnailUrl?: string | null
      readonly extraCreatorIds?: ReadonlyArray<string>
    } = {},
  ) => {
    const id = Schema.decodeUnknownSync(PostId)(crypto.randomUUID())
    const now = new Date()

    await fixture.db.insert(postsTable).values({
      id,
      slug: `editorial-${id}`,
      type: options.type === undefined ? 'post' : options.type,
      title: options.title ?? 'Editorial',
      content: options.content ?? 'Editorial body',
      description: options.description ?? null,
      draft: options.draft ?? false,
      thumbnailUrl: options.thumbnailUrl ?? null,
      musicEntityType: options.musicEntityType ?? null,
      musicEntityId: options.musicEntityId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    await fixture.db
      .insert(postCreators)
      .values([
        { postId: id, creatorId: options.ownerId ?? 'owner' },
        ...(options.extraCreatorIds ?? []).map((creatorId) => ({ postId: id, creatorId })),
      ])

    if (options.tags) await replaceEntityLabels(fixture.db, 'post', id, { tags: options.tags })

    return id
  }

  const seedMicro = async (
    options: {
      readonly ownerId?: string
      readonly draft?: boolean
      readonly title?: string | null
      readonly content?: string
      readonly tags?: ReadonlyArray<string>
      readonly musicEntityType?: string | null
      readonly musicEntityId?: string | null
      readonly musicReferencesManaged?: boolean
      readonly thumbnailUrl?: string | null
    } = {},
  ) => {
    const id = Schema.decodeUnknownSync(PostId)(crypto.randomUUID())
    const now = new Date()

    await fixture.db.insert(postsTable).values({
      id,
      slug: `micro-${id}`,
      type: 'micro',
      title: options.title ?? null,
      content: options.content ?? 'Micro body',
      draft: options.draft ?? false,
      thumbnailUrl: options.thumbnailUrl ?? null,
      musicEntityType: options.musicEntityType ?? null,
      musicEntityId: options.musicEntityId ?? null,
      musicReferencesManaged: options.musicReferencesManaged ?? false,
      createdAt: now,
      updatedAt: now,
    })
    await fixture.db
      .insert(postCreators)
      .values({ postId: id, creatorId: options.ownerId ?? 'owner' })

    if (options.tags) await replaceEntityLabels(fixture.db, 'post', id, { tags: options.tags })

    return id
  }

  await fixture.db.insert(user).values([
    {
      id: 'collab',
      name: 'Collaborator',
      email: 'collab@example.test',
      emailVerified: true,
      role: 'creator',
    },
    {
      id: 'banned-collab',
      name: 'Banned collaborator',
      email: 'banned-collab@example.test',
      emailVerified: true,
      role: 'creator',
      banned: true,
    },
  ])

  const track = DraftMusicTarget.make({ entityType: 'track', entityId: crypto.randomUUID() })
  const track2 = DraftMusicTarget.make({ entityType: 'track', entityId: crypto.randomUUID() })
  const album = DraftMusicTarget.make({ entityType: 'album', entityId: crypto.randomUUID() })

  const publicPlaylist = DraftMusicTarget.make({
    entityType: 'playlist',
    entityId: crypto.randomUUID(),
  })

  const privatePlaylist = DraftMusicTarget.make({
    entityType: 'playlist',
    entityId: crypto.randomUUID(),
  })

  await fixture.db.insert(musicTracksTable).values([
    { id: track.entityId, title: 'Track', slug: track.entityId },
    { id: track2.entityId, title: 'Track two', slug: track2.entityId },
  ])
  await fixture.db.insert(musicAlbumsTable).values({
    id: album.entityId,
    title: 'Album',
    slug: album.entityId,
  })
  await fixture.db.insert(musicPlaylistsTable).values([
    {
      id: publicPlaylist.entityId,
      title: 'Public playlist',
      slug: publicPlaylist.entityId,
      publishedAt: new Date(0),
    },
    {
      id: privatePlaylist.entityId,
      title: 'Private playlist',
      slug: privatePlaylist.entityId,
      publishedAt: new Date(Date.now() + 60_000),
    },
  ])

  return {
    fixture,
    db: fixture.db,
    clientId,
    owner,
    other,
    tokenFor,
    settings,
    callWithToken,
    command,
    errorText,
    readPost,
    snapshot,
    version,
    seedEditorial,
    seedMicro,
    track,
    track2,
    album,
    publicPlaylist,
    privatePlaylist,
    [Symbol.asyncDispose]: async () => {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

test('published editorial tags are guarded, owner-only, preserve all other fields and replay/conflict/expire', async () => {
  await using h = await harness()

  const postId = await h.seedEditorial({
    draft: false,
    title: 'Published title',
    content: 'Published body',
    description: 'Published description',
    tags: ['old'],
    musicEntityType: h.track.entityType,
    musicEntityId: h.track.entityId,
    thumbnailUrl: 'https://cdn.example.test/cover.png',
  })

  const [before] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  if (!before) throw new Error('Missing seeded editorial')

  const initialVersion = await h.version(postId)

  const input = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initialVersion,
    tags: ['Hip-Hop', 'ambient'],
  }

  const readOnly = await h.tokenFor('owner', ['posts:read', 'offline_access'])
  const denied = await h.callWithToken('set_published_editorial_tags', input, readOnly)

  expect(denied.status).toBe(200)
  expect(h.errorText(denied.body)).toContain('access_denied')
  expect(await h.db.select().from(editorialOperations)).toEqual([])
  expect((await h.db.select().from(postsTable).where(eq(postsTable.id, postId)))[0]).toEqual(before)

  const applied = h.command(
    (await h.callWithToken('set_published_editorial_tags', input, h.owner)).body,
  )

  expect(applied.post).toMatchObject({
    postId,
    type: 'post',
    title: 'Published title',
    content: 'Published body',
    description: 'Published description',
    draft: false,
    tags: ['ambient', 'hip hop'],
    creatorIds: ['owner'],
    thumbnailUrl: 'https://cdn.example.test/cover.png',
    musicEntityType: 'track',
    musicEntityId: h.track.entityId,
  })
  expect(applied.post.version).not.toBe(initialVersion)

  const [after] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  expect(after).toEqual({
    ...before,
    updatedAt: expect.any(Date),
    lastOperationId: expect.any(String),
  })
  expect(after?.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime())
  expect(after?.lastOperationId).toHaveLength(36)
  expect(await readEntityLabels(h.db, 'post', postId)).toMatchObject({
    tags: ['hip hop', 'ambient'],
  })
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  const replay = await h.callWithToken('set_published_editorial_tags', input, h.owner)
  expect(h.command(replay.body)).toEqual(applied)
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  const changed = await h.callWithToken(
    'set_published_editorial_tags',
    { ...input, tags: ['changed'] },
    h.owner,
  )

  expect(changed.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(changed.body)).toContain('conflict')
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  const stale = await h.callWithToken(
    'set_published_editorial_tags',
    { ...input, requestId: crypto.randomUUID() },
    h.owner,
  )

  expect(stale.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(stale.body)).toContain('conflict')

  const rawArtwork = await h.callWithToken(
    'set_published_editorial_tags',
    {
      ...input,
      requestId: crypto.randomUUID(),
      expectedVersion: applied.post.version,
      thumbnailUrl: 'https://evil.example.test/raw.png',
    },
    h.owner,
  )

  expect(rawArtwork.body).toMatchObject({ result: { isError: true } })
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)
  expect(
    (await h.db.select().from(postsTable).where(eq(postsTable.id, postId)))[0]?.thumbnailUrl,
  ).toBe('https://cdn.example.test/cover.png')

  const browser = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))
  const browserRow = browser[0]

  if (!browserRow) throw new Error('Missing edited row')
  expect(
    await guardedPostUpdate(
      h.db,
      browserRow,
      'owner',
      { title: 'Browser title' },
      ['browser-tag'],
      [],
    ),
  ).toHaveLength(1)

  const browserStale = await h.callWithToken(
    'set_published_editorial_tags',
    {
      ...input,
      requestId: crypto.randomUUID(),
      expectedVersion: applied.post.version,
      tags: ['stale-after-browser'],
    },
    h.owner,
  )

  expect(browserStale.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(browserStale.body)).toContain('conflict')
  expect(
    h.command((await h.callWithToken('set_published_editorial_tags', input, h.owner)).body),
  ).toEqual(applied)

  await h.db
    .update(editorialOperations)
    .set({ createdAt: new Date(0) })
    .where(eq(editorialOperations.postId, postId))
  const expired = await h.callWithToken('set_published_editorial_tags', input, h.owner)
  expect(expired.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(expired.body)).toContain('expired')

  const draftId = await h.seedEditorial({ draft: true })

  const draftDenied = await h.callWithToken(
    'set_published_editorial_tags',
    {
      requestId: crypto.randomUUID(),
      postId: draftId,
      expectedVersion: await h.version(draftId),
      tags: ['draft-denied'],
    },
    h.owner,
  )

  expect(draftDenied.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(draftDenied.body)).toContain('not_found')
  expect(await readEntityLabels(h.db, 'post', draftId)).toMatchObject({ tags: null })
}, 60_000)

test('editorial coauthor management validates users, guards ownership, preserves state and replays/conflicts', async () => {
  await using h = await harness()

  const postId = await h.seedEditorial({
    draft: true,
    title: 'Draft title',
    content: 'Draft body sentinel',
    description: 'Draft description',
    tags: ['draft-tag'],
    musicEntityType: h.track.entityType,
    musicEntityId: h.track.entityId,
    thumbnailUrl: 'https://cdn.example.test/draft-cover.png',
  })

  const [before] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  if (!before) throw new Error('Missing seeded editorial')

  const initialVersion = await h.version(postId)

  const input = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initialVersion,
    creatorIds: ['owner', 'collab', 'other'],
  }

  const outsiderRead = await h.callWithToken('get_post', { postId }, h.other)
  expect(outsiderRead.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(outsiderRead.body)).toContain('not_found')
  expect(JSON.stringify(outsiderRead.body)).not.toContain('Draft body sentinel')

  const outsider = await h.callWithToken('set_editorial_coauthors', input, h.other)
  expect(outsider.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(outsider.body)).toContain('not_found')
  expect(JSON.stringify(outsider.body)).not.toContain('Draft body sentinel')
  expect(await h.db.select().from(editorialOperations)).toEqual([])
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])

  await h.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))
  const admin = await h.tokenFor('other')
  const adminRead = await h.callWithToken('get_post', { postId }, admin)
  expect(adminRead.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(adminRead.body)).toContain('not_found')
  expect(JSON.stringify(adminRead.body)).not.toContain('Draft body sentinel')
  const adminCoauthor = await h.callWithToken('set_editorial_coauthors', input, admin)
  expect(adminCoauthor.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(adminCoauthor.body)).toContain('not_found')
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])

  const applied = h.command((await h.callWithToken('set_editorial_coauthors', input, h.owner)).body)

  expect(applied.post).toMatchObject({
    postId,
    type: 'post',
    title: 'Draft title',
    content: 'Draft body sentinel',
    description: 'Draft description',
    draft: true,
    tags: ['draft-tag'],
    creatorIds: ['collab', 'other', 'owner'],
    thumbnailUrl: 'https://cdn.example.test/draft-cover.png',
    musicEntityType: 'track',
    musicEntityId: h.track.entityId,
  })
  expect(applied.post.version).not.toBe(initialVersion)
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual(
    expect.arrayContaining([
      { postId, creatorId: 'owner' },
      { postId, creatorId: 'collab' },
      { postId, creatorId: 'other' },
    ]),
  )
  expect(
    await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)),
  ).toHaveLength(3)
  const [after] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))
  expect(after).toEqual({
    ...before,
    updatedAt: expect.any(Date),
    lastOperationId: expect.any(String),
  })
  expect(await readEntityLabels(h.db, 'post', postId)).toMatchObject({ tags: ['draft-tag'] })
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  expect(
    h.command((await h.callWithToken('set_editorial_coauthors', input, h.owner)).body),
  ).toEqual(applied)

  const missingUser = await h.callWithToken(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId,
      expectedVersion: applied.post.version,
      creatorIds: ['owner', 'missing-user'],
    },
    h.owner,
  )

  expect(missingUser.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(missingUser.body)).toContain('invalid')
  expect(
    await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)),
  ).toHaveLength(3)

  for (const invalidIds of [
    [],
    ['owner', 'owner'],
    Array.from({ length: 51 }, (_, i) => `u-${i}`),
  ]) {
    const invalid = await h.callWithToken(
      'set_editorial_coauthors',
      {
        requestId: crypto.randomUUID(),
        postId,
        expectedVersion: applied.post.version,
        creatorIds: invalidIds,
      },
      h.owner,
    )

    expect(invalid.body).toMatchObject({ result: { isError: true } })
    expect(
      await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)),
    ).toHaveLength(3)
  }

  const changed = await h.callWithToken(
    'set_editorial_coauthors',
    { ...input, creatorIds: ['owner'] },
    h.owner,
  )

  expect(changed.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(changed.body)).toContain('conflict')
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  const nextInput = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: applied.post.version,
    creatorIds: ['owner', 'collab'],
  }

  const removed = h.command(
    (await h.callWithToken('set_editorial_coauthors', nextInput, h.owner)).body,
  )

  expect(removed.post.creatorIds).toEqual(['collab', 'owner'])
  expect(removed.post.musicEntityId).toBe(h.track.entityId)
  expect(
    (await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)))
      .map((row) => row.creatorId)
      .toSorted(),
  ).toEqual(['collab', 'owner'])

  const bannedInput = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: removed.post.version,
    creatorIds: ['owner', 'collab', 'banned-collab'],
  }

  const bannedAdded = h.command(
    (await h.callWithToken('set_editorial_coauthors', bannedInput, h.owner)).body,
  )

  expect(bannedAdded.post.creatorIds).toEqual(['banned-collab', 'collab', 'owner'])
  expect(
    (await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)))
      .map((row) => row.creatorId)
      .toSorted(),
  ).toEqual(['banned-collab', 'collab', 'owner'])

  const microId = await h.seedMicro()

  const wrongType = await h.callWithToken(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId: microId,
      expectedVersion: await h.version(microId),
      creatorIds: ['owner'],
    },
    h.owner,
  )

  expect(wrongType.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(wrongType.body)).toContain('not_found')

  const [currentRow] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  if (!currentRow) throw new Error('Missing edited row')
  expect(
    await guardedPostUpdate(h.db, currentRow, 'owner', { title: 'Browser changed' }, undefined, []),
  ).toHaveLength(1)

  const browserStale = await h.callWithToken(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId,
      expectedVersion: bannedAdded.post.version,
      creatorIds: ['owner', 'collab', 'other'],
    },
    h.owner,
  )

  expect(browserStale.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(browserStale.body)).toContain('conflict')

  await h.db
    .update(editorialOperations)
    .set({ createdAt: new Date(0) })
    .where(eq(editorialOperations.postId, postId))
  const expired = await h.callWithToken('set_editorial_coauthors', nextInput, h.owner)
  expect(expired.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(expired.body)).toContain('expired')
}, 60_000)

test('editorial coauthor self-removal is rejected before DML while retaining the acting author', async () => {
  await using h = await harness()

  const postId = await h.seedEditorial({
    draft: true,
    title: 'Safe coauthor post',
    content: 'Coauthor body sentinel',
    extraCreatorIds: ['collab'],
  })

  const initialVersion = await h.version(postId)
  const [beforePost] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  if (!beforePost) throw new Error('Missing seeded editorial')

  const beforeCreators = await h.db
    .select()
    .from(postCreators)
    .where(eq(postCreators.postId, postId))

  const beforeReceipts = await h.db.select().from(editorialOperations)

  const selfRemovalInput = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initialVersion,
    creatorIds: ['collab'],
  }

  for (const attempt of [selfRemovalInput, selfRemovalInput]) {
    const rejected = await h.callWithToken('set_editorial_coauthors', attempt, h.owner)

    expect(rejected.status).toBe(200)
    expect(rejected.body).toMatchObject({ result: { isError: true } })
    const text = h.errorText(rejected.body)
    expect(text).toContain('invalid_input')
    expect(text).toContain('retain your own user ID')
    expect(text).toContain('ownership')
  }

  expect(await h.db.select().from(postsTable).where(eq(postsTable.id, postId))).toEqual([
    beforePost,
  ])
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual(
    beforeCreators,
  )
  expect(await h.db.select().from(editorialOperations)).toEqual(beforeReceipts)
  expect(beforeReceipts).toEqual([])

  const outsider = await h.callWithToken(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId,
      expectedVersion: initialVersion,
      creatorIds: ['collab'],
    },
    h.other,
  )

  expect(outsider.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(outsider.body)).toContain('not_found')
  expect(h.errorText(outsider.body)).not.toContain('retain your own user ID')
  expect(await h.db.select().from(postsTable).where(eq(postsTable.id, postId))).toEqual([
    beforePost,
  ])
  expect(await h.db.select().from(editorialOperations)).toEqual([])

  expect(
    await guardedPostUpdate(h.db, beforePost, 'owner', { title: 'Browser bump' }, undefined, []),
  ).toHaveLength(1)

  const stale = await h.callWithToken(
    'set_editorial_coauthors',
    { ...selfRemovalInput, requestId: crypto.randomUUID() },
    h.owner,
  )

  expect(stale.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(stale.body)).toContain('conflict')
  expect(h.errorText(stale.body)).not.toContain('retain your own user ID')
  expect(await h.db.select().from(editorialOperations)).toEqual([])

  const validInput = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: await h.version(postId),
    creatorIds: ['owner', 'banned-collab'],
  }

  const applied = h.command(
    (await h.callWithToken('set_editorial_coauthors', validInput, h.owner)).body,
  )

  expect(applied.post).toMatchObject({
    postId,
    creatorIds: ['banned-collab', 'owner'],
    draft: true,
  })
  expect(
    (await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)))
      .map((row) => row.creatorId)
      .toSorted(),
  ).toEqual(['banned-collab', 'owner'])
  expect(
    h.command((await h.callWithToken('set_editorial_coauthors', validInput, h.owner)).body),
  ).toEqual(applied)
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)
})

test('micro canonical music attachment validates public targets, preserves fields/state and replays/conflicts', async () => {
  await using h = await harness()

  const postId = await h.seedMicro({
    draft: false,
    title: 'Micro title',
    content: 'Micro body',
    tags: ['micro-tag'],
    thumbnailUrl: 'https://cdn.example.test/micro-cover.png',
  })

  const [before] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  if (!before) throw new Error('Missing seeded micro')

  const initialVersion = await h.version(postId)

  const input = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initialVersion,
    musicEntityType: 'track',
    musicEntityId: h.track.entityId.toUpperCase(),
  }

  const noMicroScope = await h.tokenFor('owner', ['posts:read', 'offline_access'])
  const denied = await h.callWithToken('set_micro_music', input, noMicroScope)
  expect(denied.status).toBe(200)
  expect(h.errorText(denied.body)).toContain('access_denied')
  expect(await h.db.select().from(editorialOperations)).toEqual([])

  const applied = h.command((await h.callWithToken('set_micro_music', input, h.owner)).body)
  expect(applied.post).toMatchObject({
    postId,
    type: 'micro',
    title: 'Micro title',
    content: 'Micro body',
    draft: false,
    tags: ['micro-tag'],
    creatorIds: ['owner'],
    thumbnailUrl: 'https://cdn.example.test/micro-cover.png',
    musicEntityType: 'track',
    musicEntityId: h.track.entityId,
  })
  expect(applied.post.version).not.toBe(initialVersion)
  const [after] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))
  expect(after).toEqual({
    ...before,
    musicEntityType: 'track',
    musicEntityId: h.track.entityId,
    updatedAt: expect.any(Date),
    lastOperationId: expect.any(String),
  })
  expect(after?.lastOperationId).toHaveLength(36)
  expect(await readEntityLabels(h.db, 'post', postId)).toMatchObject({ tags: ['micro-tag'] })
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  const sameIntent = await h.callWithToken(
    'set_micro_music',
    { ...input, musicEntityId: h.track.entityId.toLowerCase() },
    h.owner,
  )

  expect(h.command(sameIntent.body)).toEqual(applied)

  const changed = await h.callWithToken(
    'set_micro_music',
    {
      ...input,
      requestId: crypto.randomUUID(),
      musicEntityType: 'album',
      musicEntityId: h.album.entityId,
    },
    h.owner,
  )

  expect(changed.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(changed.body)).toContain('conflict')

  for (const invalidTarget of [
    { musicEntityType: 'track', musicEntityId: 'not-a-catalog-id' },
    { musicEntityType: null, musicEntityId: h.album.entityId },
  ]) {
    const invalid = await h.callWithToken(
      'set_micro_music',
      {
        requestId: crypto.randomUUID(),
        postId,
        expectedVersion: applied.post.version,
        ...invalidTarget,
      },
      h.owner,
    )

    expect(invalid.body).toMatchObject({ result: { isError: true } })
  }

  for (const missingTarget of [
    { musicEntityType: 'track', musicEntityId: crypto.randomUUID() },
    { musicEntityType: 'album', musicEntityId: crypto.randomUUID() },
    { musicEntityType: 'playlist', musicEntityId: h.privatePlaylist.entityId },
  ]) {
    const missing = await h.callWithToken(
      'set_micro_music',
      {
        requestId: crypto.randomUUID(),
        postId,
        expectedVersion: applied.post.version,
        ...missingTarget,
      },
      h.owner,
    )

    expect(missing.body).toMatchObject({ result: { isError: true } })
    expect(h.errorText(missing.body)).toContain('not_found')
    expect(await h.db.select().from(editorialOperations)).toHaveLength(1)
  }

  const changedRow = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))
  const browserRow = changedRow[0]

  if (!browserRow) throw new Error('Missing edited micro')
  expect(
    await guardedPostUpdate(h.db, browserRow, 'owner', { content: 'Browser micro' }, undefined, []),
  ).toHaveLength(1)

  const browserStale = await h.callWithToken(
    'set_micro_music',
    {
      requestId: crypto.randomUUID(),
      postId,
      expectedVersion: applied.post.version,
      musicEntityType: 'playlist',
      musicEntityId: h.publicPlaylist.entityId,
    },
    h.owner,
  )

  expect(browserStale.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(browserStale.body)).toContain('conflict')
  expect(h.command((await h.callWithToken('set_micro_music', input, h.owner)).body)).toEqual(
    applied,
  )

  const currentVersion = await h.version(postId)

  const clearedInput = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: currentVersion,
    musicEntityType: null,
    musicEntityId: null,
  }

  const cleared = h.command((await h.callWithToken('set_micro_music', clearedInput, h.owner)).body)
  expect(cleared.post).toMatchObject({
    postId,
    type: 'micro',
    content: 'Browser micro',
    draft: false,
    musicEntityType: null,
    musicEntityId: null,
  })
  expect(h.command((await h.callWithToken('set_micro_music', clearedInput, h.owner)).body)).toEqual(
    cleared,
  )

  const draftMicro = await h.seedMicro({ draft: true, content: 'Draft micro' })

  const draftAttached = h.command(
    (
      await h.callWithToken(
        'set_micro_music',
        {
          requestId: crypto.randomUUID(),
          postId: draftMicro,
          expectedVersion: await h.version(draftMicro),
          musicEntityType: 'playlist',
          musicEntityId: h.publicPlaylist.entityId,
        },
        h.owner,
      )
    ).body,
  )

  expect(draftAttached.post).toMatchObject({
    draft: true,
    musicEntityType: 'playlist',
    musicEntityId: h.publicPlaylist.entityId,
  })

  const managedMicro = await h.seedMicro({
    draft: false,
    musicReferencesManaged: true,
  })

  const frozen = await h.callWithToken(
    'set_micro_music',
    {
      requestId: crypto.randomUUID(),
      postId: managedMicro,
      expectedVersion: await h.version(managedMicro),
      musicEntityType: 'album',
      musicEntityId: h.album.entityId,
    },
    h.owner,
  )

  expect(frozen.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(frozen.body)).toContain('frozen')

  await h.db
    .update(editorialOperations)
    .set({ createdAt: new Date(0) })
    .where(eq(editorialOperations.postId, postId))
  const expired = await h.callWithToken('set_micro_music', input, h.owner)
  expect(expired.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(expired.body)).toContain('expired')
}, 60_000)

test('legacy null-type editorial rows follow non-micro editorial classification', async () => {
  await using h = await harness()

  const legacyPublished = await h.seedEditorial({
    type: null,
    draft: false,
    title: 'Legacy editorial',
    content: 'Legacy editorial body',
    tags: ['legacy-old'],
  })

  const tagsInput = {
    requestId: crypto.randomUUID(),
    postId: legacyPublished,
    expectedVersion: await h.version(legacyPublished),
    tags: ['Legacy New'],
  }

  const tagged = h.command(
    (await h.callWithToken('set_published_editorial_tags', tagsInput, h.owner)).body,
  )

  expect(tagged.post).toMatchObject({
    postId: legacyPublished,
    type: 'post',
    title: 'Legacy editorial',
    content: 'Legacy editorial body',
    draft: false,
    tags: ['Legacy New'],
  })
  expect(
    (await h.db.select().from(postsTable).where(eq(postsTable.id, legacyPublished)))[0],
  ).toMatchObject({ type: null, draft: false })

  const legacyDraft = await h.seedEditorial({
    type: null,
    draft: true,
    title: 'Legacy draft',
    content: 'Legacy draft body',
  })

  const coauthorInput = {
    requestId: crypto.randomUUID(),
    postId: legacyDraft,
    expectedVersion: await h.version(legacyDraft),
    creatorIds: ['owner', 'collab'],
  }

  const coauthored = h.command(
    (await h.callWithToken('set_editorial_coauthors', coauthorInput, h.owner)).body,
  )

  expect(coauthored.post).toMatchObject({
    postId: legacyDraft,
    type: 'post',
    draft: true,
    creatorIds: ['collab', 'owner'],
  })
  expect(
    (await h.db.select().from(postsTable).where(eq(postsTable.id, legacyDraft)))[0],
  ).toMatchObject({ type: null, draft: true })

  const microAttempt = await h.callWithToken(
    'set_micro_music',
    {
      requestId: crypto.randomUUID(),
      postId: legacyPublished,
      expectedVersion: await h.version(legacyPublished),
      musicEntityType: 'track',
      musicEntityId: h.track.entityId,
    },
    h.owner,
  )

  expect(microAttempt.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(microAttempt.body)).toContain('not_found')
  expect(
    (await h.db.select().from(postsTable).where(eq(postsTable.id, legacyPublished)))[0],
  ).toMatchObject({ type: null, musicEntityType: null, musicEntityId: null })
}, 60_000)

test('revocation rolls back the whole batch and private unowned posts remain non-disclosing to outsiders and admins', async () => {
  await using h = await harness()
  const postId = await h.seedEditorial({ draft: false, tags: ['before-revoke'] })
  const initialVersion = await h.version(postId)

  const input = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initialVersion,
    tags: ['applied'],
  }

  const applied = h.command(
    (await h.callWithToken('set_published_editorial_tags', input, h.owner)).body,
  )

  expect(applied.post.tags).toEqual(['applied'])

  const beforeRevoke = {
    post: await h.db.select().from(postsTable).where(eq(postsTable.id, postId)),
    labels: await h.db.select().from(entityLabelsTable),
    receipts: await h.db.select().from(editorialOperations),
  }

  const nextInput = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: applied.post.version,
    tags: ['rolled-back'],
  }

  await h.db.$client
    .prepare(
      `CREATE TRIGGER revoke_authoring_client AFTER INSERT ON entity_labels
       BEGIN UPDATE oauth_client SET disabled = 1 WHERE client_id = '${h.clientId}'; END`,
    )
    .run()
  const rolledBack = await h.callWithToken('set_published_editorial_tags', nextInput, h.owner)
  expect(rolledBack.body).toMatchObject({ result: { isError: true } })
  expect(h.errorText(rolledBack.body)).toContain('unavailable')
  expect({
    post: await h.db.select().from(postsTable).where(eq(postsTable.id, postId)),
    labels: await h.db.select().from(entityLabelsTable),
    receipts: await h.db.select().from(editorialOperations),
  }).toEqual(beforeRevoke)
  await h.db.$client.prepare('DROP TRIGGER revoke_authoring_client').run()
  await h.db
    .update(oauthClient)
    .set({ disabled: false })
    .where(eq(oauthClient.clientId, h.clientId))

  const retried = await h.callWithToken('set_published_editorial_tags', nextInput, h.owner)
  expect(h.command(retried.body).post.tags).toEqual(['rolled-back'])

  await h.db.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, h.clientId))
  const revokedReplay = await h.callWithToken('set_published_editorial_tags', input, h.owner)
  expect(revokedReplay.status).toBe(401)
  expect(revokedReplay.text).not.toContain('Published')

  const revokedNew = await h.callWithToken(
    'set_published_editorial_tags',
    {
      ...nextInput,
      requestId: crypto.randomUUID(),
      expectedVersion: await h.version(postId),
      tags: ['revoked'],
    },
    h.owner,
  )

  expect(revokedNew.status).toBe(401)
  await h.db
    .update(oauthClient)
    .set({ disabled: false })
    .where(eq(oauthClient.clientId, h.clientId))

  await h.db.update(oauthAccessToken).set({ revoked: new Date() })
  const expiredToken = await h.callWithToken('set_published_editorial_tags', input, h.owner)
  expect(expiredToken.status).toBe(401)
  await h.db.update(oauthAccessToken).set({ revoked: null })
  await h.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))

  const bannedOwner = await h.callWithToken(
    'set_published_editorial_tags',
    {
      ...nextInput,
      requestId: crypto.randomUUID(),
      expectedVersion: await h.version(postId),
      tags: ['banned'],
    },
    h.owner,
  )

  expect(bannedOwner.status).toBe(401)
  await h.db.update(user).set({ banned: false }).where(eq(user.id, 'owner'))

  const privateEditorial = await h.seedEditorial({
    draft: true,
    title: 'Private editorial sentinel',
    content: 'Private editorial body sentinel',
  })

  const privateMicro = await h.seedMicro({
    draft: true,
    content: 'Private micro body sentinel',
  })

  const privateVersion = await h.version(privateEditorial)
  const privateMicroVersion = await h.version(privateMicro)
  const outsiderRead = await h.callWithToken('get_post', { postId: privateEditorial }, h.other)

  const outsiderCoauthor = await h.callWithToken(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId: privateEditorial,
      expectedVersion: privateVersion,
      creatorIds: ['owner', 'other'],
    },
    h.other,
  )

  const outsiderMicroMusic = await h.callWithToken(
    'set_micro_music',
    {
      requestId: crypto.randomUUID(),
      postId: privateMicro,
      expectedVersion: privateMicroVersion,
      musicEntityType: 'track',
      musicEntityId: h.track.entityId,
    },
    h.other,
  )

  for (const denied of [outsiderRead, outsiderCoauthor, outsiderMicroMusic]) {
    expect(denied.body).toMatchObject({ result: { isError: true } })
    expect(h.errorText(denied.body)).toContain('not_found')
    expect(JSON.stringify(denied.body)).not.toContain('Private editorial')
    expect(JSON.stringify(denied.body)).not.toContain('Private micro')
  }

  expect(
    await h.db.select().from(postCreators).where(eq(postCreators.postId, privateEditorial)),
  ).toEqual([{ postId: privateEditorial, creatorId: 'owner' }])
  expect(
    (await h.db.select().from(postsTable).where(eq(postsTable.id, privateMicro)))[0],
  ).toMatchObject({ musicEntityType: null, musicEntityId: null, draft: true })

  await h.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))
  const admin = await h.tokenFor('other')
  const adminRead = await h.callWithToken('get_post', { postId: privateEditorial }, admin)

  const adminCoauthor = await h.callWithToken(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId: privateEditorial,
      expectedVersion: privateVersion,
      creatorIds: ['owner', 'other'],
    },
    admin,
  )

  const adminMicroMusic = await h.callWithToken(
    'set_micro_music',
    {
      requestId: crypto.randomUUID(),
      postId: privateMicro,
      expectedVersion: privateMicroVersion,
      musicEntityType: 'track',
      musicEntityId: h.track.entityId,
    },
    admin,
  )

  for (const denied of [adminRead, adminCoauthor, adminMicroMusic]) {
    expect(denied.body).toMatchObject({ result: { isError: true } })
    expect(h.errorText(denied.body)).toContain('not_found')
    expect(JSON.stringify(denied.body)).not.toContain('Private editorial')
    expect(JSON.stringify(denied.body)).not.toContain('Private micro')
  }

  expect(
    await h.db.select().from(postCreators).where(eq(postCreators.postId, privateEditorial)),
  ).toEqual([{ postId: privateEditorial, creatorId: 'owner' }])
  expect(
    h.readPost((await h.callWithToken('get_post', { postId: privateEditorial }, h.owner)).body).post
      .title,
  ).toBe('Private editorial sentinel')
}, 60_000)
