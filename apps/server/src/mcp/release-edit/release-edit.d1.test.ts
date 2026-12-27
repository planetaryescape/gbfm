import { createHash } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { readEntityLabels } from '@/db/labels'
import { Database } from '@/db/layer'
import { musicLabelCreatorsTable, musicLabelsTable } from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { releasesTable } from '@/db/release.schema'
import { entityLabelsTable } from '@/db/tags.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { makeMcpRoutes } from '@/http/editorial-mcp.routes'
import { AuthLive } from '@/lib/auth'
import { MdxServiceLayer } from '@/lib/mdx'
import { composeMcpToolkits } from '@/mcp/server'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { RecordingEmailTransportLayer } from '@/services/email-transport.service'
import { PostServiceLayer } from '@/services/post.service'
import { ReleaseServiceLayer } from '@/services/release.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { McpOperationStore, createMcpOperationStore, type JsonValue } from '../operations/store'
import {
  PreparedReleaseArtworkUpload,
  ReleaseCommandResult,
  ReleaseForEditResult,
  type PrepareReleaseArtworkUploadInput,
} from './contracts'
import { ReleaseEditHandlersLive, ReleaseEditToolkit } from './toolkit'

const bytes = (text: string) => new TextEncoder().encode(text)

const md5 = (value: Uint8Array) => createHash('md5').update(value).digest('base64')

const memoryStorage = () => {
  const objects = new Map<string, { bytes: Uint8Array; metadata: Record<string, string> }>()

  const copies: Array<{ source: string; destination: string }> = []
  let failCopies = false

  const unused = () => Promise.reject(new Error('Unexpected storage operation'))

  const store: ObjectStoreClient = {
    provider: 'r2',
    putObject: unused,
    presignPutObject: async ({ key, expiresInSeconds }) =>
      `https://upload.example.test/${encodeURIComponent(key)}?expires=${expiresInSeconds}`,
    deleteObject: unused,
    copyObject: async (_bucket, source, destination) => {
      if (failCopies) throw new Error('Disposable copy outage')

      const object = objects.get(source)

      if (!object) throw new Error('Missing source object')

      objects.set(destination, { ...object, metadata: { ...object.metadata } })
      copies.push({ source, destination })
    },
    headObject: async (_bucket, key) => {
      const object = objects.get(key)

      return object ? { size: object.bytes.length, metadata: object.metadata } : null
    },
    listObjects: unused,
    listBuckets: unused,
    createMultipartUpload: unused,
    presignUploadPart: unused,
    completeMultipartUpload: unused,
    abortMultipartUpload: unused,
    listMultipartParts: unused,
  }

  return {
    store,
    objects,
    copies,
    put: (key: string, body: Uint8Array, receipt: string) =>
      objects.set(key, { bytes: body, metadata: { 'artwork-receipt': receipt } }),
    setFail: (value: boolean) => {
      failCopies = value
    },
  }
}

const harness = async () => {
  const fixture = await createEditorialOAuthFixture()

  const scopes = [
    'creator:read',
    'creator:write',
    'assets:upload',
    'content:publish',
    'content:delete',
    'offline_access',
  ]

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

  const storage = memoryStorage()

  const configuration = Layer.succeed(ConfigService, {
    ...fixture.config,
    auth: {
      ...fixture.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  })

  const database = Layer.succeed(Database, fixture.db)

  const operationStore = Layer.succeed(McpOperationStore, createMcpOperationStore(fixture.database))

  const base = Layer.mergeAll(
    configuration,
    MdxServiceLayer,
    Layer.succeed(ObjectStoreClient, storage.store),
    UploadAssetServiceLayer,
  ).pipe(Layer.provideMerge(database))

  const email = EmailDeliveryLive.pipe(
    Layer.provide(RecordingEmailTransportLayer),
    Layer.provide(base),
  )

  const services = Layer.mergeAll(
    base,
    operationStore,
    PostServiceLayer.pipe(Layer.provide(base)),
    ReleaseServiceLayer.pipe(Layer.provide(base)),
    EditorialOAuthLive.pipe(Layer.provide(base)),
    AuthLive.pipe(Layer.provide(email), Layer.provide(base)),
  )

  const app = HttpRouter.toWebHandler(
    makeMcpRoutes(composeMcpToolkits(ReleaseEditToolkit), ReleaseEditHandlersLive).pipe(
      Layer.provide(services),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )

  const call = async (name: string, input: JsonValue, accessToken = owner.access_token) => {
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

    return {
      status: response.status,
      body:
        body.length === 0
          ? null
          : response.headers.get('content-type')?.includes('json')
            ? JSON.parse(body)
            : body,
    }
  }

  const decodeCommand = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: ReleaseCommandResult }) }),
  )

  const decodeRelease = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: ReleaseForEditResult }) }),
  )

  const decodeArtwork = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedReleaseArtworkUpload }) }),
  )

  const command = async (name: string, input: JsonValue, accessToken = owner.access_token) =>
    decodeCommand((await call(name, input, accessToken)).body).result.structuredContent

  const errorText = async (name: string, input: JsonValue, accessToken = owner.access_token) =>
    Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.Literal(true),
          content: Schema.Array(Schema.Struct({ text: Schema.String })),
        }),
      }),
    )((await call(name, input, accessToken)).body).result.content[0]?.text ?? ''

  const seedLabel = async (ownerId = 'owner', id = crypto.randomUUID()) => {
    const slug = `label-${id}`

    await fixture.db.insert(musicLabelsTable).values({
      id,
      name: `Label ${id}`,
      slug,
      content: '',
    })
    await fixture.db.insert(musicLabelCreatorsTable).values({ labelId: id, creatorId: ownerId })

    return id
  }

  const prepareArtwork = async (
    name = 'release-cover.png',
    content = 'release-cover-bytes',
    actorToken = owner.access_token,
  ) => {
    const imageBytes = bytes(content)

    const input: typeof PrepareReleaseArtworkUploadInput.Type = {
      requestId: crypto.randomUUID(),
      fileName: name,
      contentType: 'image/png',
      fileSize: imageBytes.length,
      contentMd5: md5(imageBytes),
    }

    const prepared = decodeArtwork(
      (await call('prepare_release_artwork_upload', input, actorToken)).body,
    ).result.structuredContent

    return { input, prepared, bytes: imageBytes }
  }

  await fixture.db.insert(user).values({
    id: 'stranger',
    name: 'Stranger',
    email: 'stranger@example.com',
    emailVerified: true,
    role: 'creator',
  })

  return {
    fixture,
    storage,
    call,
    command,
    errorText,
    tokenFor,
    owner,
    other,
    seedLabel,
    prepareArtwork,
    decodeRelease,
    [Symbol.asyncDispose]: async () => {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

test('release authoring creates drafts, reads for edit and updates metadata with revision CAS and ownership', async () => {
  await using h = await harness()

  const labelId = await h.seedLabel()

  const foreignLabelId = await h.seedLabel('other')

  const createInput = {
    requestId: crypto.randomUUID(),
    title: 'Initial Release',
    slug: 'initial-release',
    description: 'Original description',
    content: 'Original **release** body',
    labelId,
    releaseDate: '2026-08-01T00:00:00.000Z',
    tags: ['Hip Hop', 'ambient'],
    streamingLinks: [{ platform: 'Bandcamp', url: 'https://artist.bandcamp.com/album/release' }],
  }

  const created = await h.command('create_release', createInput)

  expect(created).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', revision: 0, state: 'unpublished' },
  })

  const releaseId = created.target.targetId

  expect(await h.command('create_release', createInput)).toMatchObject({
    replayed: true,
    target: created.target,
  })

  expect(
    await h.errorText('create_release', { ...createInput, requestId: crypto.randomUUID() }),
  ).toContain('conflict')

  const [stored] = await h.fixture.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(stored).toMatchObject({
    title: 'Initial Release',
    slug: 'initial-release',
    description: 'Original description',
    content: 'Original **release** body',
    draft: true,
    revision: 0,
    labelId,
  })

  expect(stored?.lastOperationId).toHaveLength(36)

  expect(await readEntityLabels(h.fixture.db, 'release', releaseId)).toMatchObject({
    tags: ['hip hop', 'ambient'],
  })

  const read = h.decodeRelease(
    (await h.call('get_release_for_edit', { target: { slug: 'initial-release' } })).body,
  ).result.structuredContent

  expect(read.release).toMatchObject({
    id: releaseId,
    slug: 'initial-release',
    title: 'Initial Release',
    description: 'Original description',
    content: 'Original **release** body',
    draft: true,
    revision: 0,
    tags: ['hip hop', 'ambient'],
    labelId,
    releaseDate: '2026-08-01T00:00:00.000Z',
    streamingLinks: [{ platform: 'Bandcamp', url: 'https://artist.bandcamp.com/album/release' }],
    thumbnailUrl: null,
  })

  const readById = h.decodeRelease(
    (await h.call('get_release_for_edit', { target: { id: releaseId } })).body,
  ).result.structuredContent

  expect(readById.release).toMatchObject({
    id: releaseId,
    slug: 'initial-release',
    revision: 0,
  })

  expect(
    await h.errorText('get_release_for_edit', { target: { id: releaseId } }, h.other.access_token),
  ).toContain('access_denied')

  const deniedUpdate = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 0,
    labelId: foreignLabelId,
  }

  expect(await h.errorText('update_release_metadata', deniedUpdate)).toContain('access_denied')

  expect(
    await h.errorText(
      'update_release_metadata',
      { ...deniedUpdate, requestId: crypto.randomUUID(), labelId },
      h.other.access_token,
    ),
  ).toContain('access_denied')

  const updateInput = {
    requestId: crypto.randomUUID(),
    target: { slug: 'initial-release' },
    expectedRevision: 0,
    title: 'Updated Release',
    description: null,
    slug: 'updated-release',
    content: 'Updated **release** body',
    tags: ['Dub Techno'],
    labelId,
    releaseDate: '2026-09-15T12:00:00.000Z',
    streamingLinks: [{ platform: 'Spotify', url: 'https://open.spotify.com/album/release' }],
  }

  const updated = await h.command('update_release_metadata', updateInput)

  expect(updated).toMatchObject({
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 1, state: 'unpublished' },
  })

  expect(await h.command('update_release_metadata', updateInput)).toMatchObject({
    replayed: true,
    target: updated.target,
  })

  expect(
    await h.errorText('update_release_metadata', {
      ...updateInput,
      target: { id: releaseId },
      requestId: crypto.randomUUID(),
      title: 'Changed payload',
    }),
  ).toContain('conflict')

  expect(
    await h.errorText('update_release_metadata', {
      ...updateInput,
      target: { id: releaseId },
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
    }),
  ).toContain('conflict')

  expect(
    await h.errorText('update_release_metadata', {
      ...updateInput,
      requestId: crypto.randomUUID(),
      target: { id: releaseId },
      expectedRevision: 1,
      thumbnailUrl: 'https://example.test/raw-cover.png',
    }),
  ).toContain('Invalid parameters')

  const [afterUpdate] = await h.fixture.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(afterUpdate).toMatchObject({
    title: 'Updated Release',
    description: null,
    slug: 'updated-release',
    content: 'Updated **release** body',
    draft: true,
    revision: 1,
    labelId,
  })

  expect(afterUpdate?.releaseDate?.toISOString()).toBe('2026-09-15T12:00:00.000Z')

  expect(afterUpdate?.streamingLinks).toEqual([
    { platform: 'Spotify', url: 'https://open.spotify.com/album/release' },
  ])

  expect(await readEntityLabels(h.fixture.db, 'release', releaseId)).toMatchObject({
    tags: ['dub techno'],
  })

  await h.command('create_release', {
    requestId: crypto.randomUUID(),
    title: 'Taken Release',
    slug: 'taken-release',
    content: 'Body',
    labelId,
    releaseDate: '2026-12-01T00:00:00.000Z',
  })

  expect(
    await h.errorText('update_release_metadata', {
      requestId: crypto.randomUUID(),
      target: { id: releaseId },
      expectedRevision: 1,
      slug: 'taken-release',
    }),
  ).toContain('conflict')

  expect(
    (
      await h.fixture.db
        .select({ slug: releasesTable.slug, revision: releasesTable.revision })
        .from(releasesTable)
        .where(eq(releasesTable.id, releaseId))
    )[0],
  ).toEqual({ slug: 'updated-release', revision: 1 })
})

test('publish_release rewrites private media, repairs failed copies on identical retry and preserves revision CAS', async () => {
  await using h = await harness()

  const labelId = await h.seedLabel()

  const releaseId = crypto.randomUUID()

  const coverKey = 'private/owner/image/release/cover.png'

  const inlineKey = 'private/owner/image/release/inline.png'

  const assetUrl = (key: string) => `${h.fixture.config.urls.bucketRouter}/user-content/${key}`

  const publicKey = (key: string) => key.replace(/^private\//, 'public/')

  const baseTime = 1_700_300_000_000

  h.storage.put(coverKey, bytes('cover-bytes'), 'cover-receipt')
  h.storage.put(inlineKey, bytes('inline-bytes'), 'inline-receipt')

  await h.fixture.db.insert(releasesTable).values({
    id: releaseId,
    title: 'Publish Release',
    slug: 'publish-release',
    content: `Body\n\n![inline](${assetUrl(inlineKey)})`,
    thumbnailUrl: assetUrl(coverKey),
    draft: true,
    labelId,
    releaseDate: new Date(baseTime),
    revision: 2,
    createdAt: new Date(baseTime),
    updatedAt: new Date(baseTime),
  })

  const input = {
    requestId: crypto.randomUUID(),
    target: { slug: 'publish-release' },
    expectedRevision: 2,
  }

  h.storage.setFail(true)

  expect(await h.errorText('publish_release', input)).toContain('unavailable')

  const [committed] = await h.fixture.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(committed).toMatchObject({
    draft: false,
    revision: 3,
    thumbnailUrl: assetUrl(publicKey(coverKey)),
  })

  expect(committed?.content).toContain(assetUrl(publicKey(inlineKey)))

  expect(h.storage.copies).toEqual([])

  expect(h.storage.objects.has(publicKey(coverKey))).toBe(false)

  expect(h.storage.objects.has(publicKey(inlineKey))).toBe(false)

  h.storage.setFail(false)

  const repaired = await h.command('publish_release', input)

  expect(repaired).toMatchObject({
    status: 'applied',
    replayed: true,
    target: { kind: 'release', targetId: releaseId, revision: 3, state: 'published' },
  })

  expect(h.storage.objects.get(publicKey(coverKey))?.bytes).toEqual(bytes('cover-bytes'))

  expect(h.storage.objects.get(publicKey(inlineKey))?.bytes).toEqual(bytes('inline-bytes'))

  expect(h.storage.copies).toHaveLength(2)

  expect(await h.command('publish_release', input)).toMatchObject({
    replayed: true,
    target: repaired.target,
  })

  expect(
    await h.errorText('publish_release', {
      ...input,
      requestId: crypto.randomUUID(),
      expectedRevision: 3,
    }),
  ).toContain('conflict')

  const unpublishInput = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 3,
  }

  const unpublished = await h.command('unpublish_release', unpublishInput)

  expect(unpublished).toMatchObject({
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 4, state: 'unpublished' },
  })

  expect(await h.command('unpublish_release', unpublishInput)).toMatchObject({
    replayed: true,
    target: unpublished.target,
  })

  expect(
    await h.errorText('unpublish_release', {
      ...unpublishInput,
      requestId: crypto.randomUUID(),
      expectedRevision: 4,
    }),
  ).toContain('conflict')

  const [unpublishedRow] = await h.fixture.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(unpublishedRow).toMatchObject({ draft: true, revision: 4 })

  expect(h.storage.copies).toHaveLength(2)
})

test('staged release artwork verifies receipts, attaches assets and rejects raw URLs', async () => {
  await using h = await harness()

  const labelId = await h.seedLabel()

  const created = await h.command('create_release', {
    requestId: crypto.randomUUID(),
    title: 'Artwork Release',
    slug: 'artwork-release',
    content: 'Body',
    labelId,
    releaseDate: '2026-10-01T00:00:00.000Z',
  })

  const releaseId = created.target.targetId

  const first = await h.prepareArtwork('release-cover.png', 'release-cover-bytes')

  expect(first.prepared.upload.key).toMatch(/^private\/owner\/image\//)

  expect(first.prepared.upload.headers).toMatchObject({
    'content-type': 'image/png',
    'content-length': String(first.bytes.length),
    'content-md5': first.input.contentMd5,
    'if-none-match': '*',
    'x-amz-meta-artwork-receipt': first.prepared.upload.assetId,
  })

  const replaceInput = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 0,
    coverUpload: first.input,
  }

  expect(await h.errorText('replace_release_artwork', replaceInput)).toContain('invalid_input')

  h.storage.put(first.prepared.upload.key, first.bytes, 'wrong-receipt')

  expect(await h.errorText('replace_release_artwork', replaceInput)).toContain('invalid_input')

  h.storage.put(first.prepared.upload.key, first.bytes, first.prepared.upload.assetId)

  const replaced = await h.command('replace_release_artwork', replaceInput)

  expect(replaced).toMatchObject({
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 1, state: 'unpublished' },
  })

  expect(await h.command('replace_release_artwork', replaceInput)).toMatchObject({
    replayed: true,
    target: replaced.target,
  })

  expect(
    await h.errorText('replace_release_artwork', {
      ...replaceInput,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      thumbnailUrl: 'https://example.test/raw-cover.png',
    }),
  ).toContain('Invalid parameters')

  const [afterArtwork] = await h.fixture.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(afterArtwork?.thumbnailUrl).toBe(first.prepared.upload.publicUrl)

  expect(
    await h.fixture.db
      .select()
      .from(uploadAssetsTable)
      .where(eq(uploadAssetsTable.attachedToId, releaseId)),
  ).toMatchObject([{ status: 'attached', attachedToTable: 'releases' }])

  const second = await h.prepareArtwork('replacement-cover.png', 'replacement-cover-bytes')
  h.storage.put(second.prepared.upload.key, second.bytes, second.prepared.upload.assetId)

  const replacedAgain = await h.command('replace_release_artwork', {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 1,
    coverUpload: second.input,
  })

  expect(replacedAgain).toMatchObject({
    target: { kind: 'release', targetId: releaseId, revision: 2, state: 'unpublished' },
  })

  const published = await h.command('publish_release', {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 2,
  })

  expect(published).toMatchObject({
    target: { kind: 'release', targetId: releaseId, revision: 3, state: 'published' },
  })

  const [liveRelease] = await h.fixture.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(liveRelease?.thumbnailUrl).toBe(
    second.prepared.upload.publicUrl.replace('/private/', '/public/'),
  )

  expect(h.storage.copies).toHaveLength(1)
})

test('delete_release removes the release and owned tag links with scoped consent and replay', async () => {
  await using h = await harness()

  const labelId = await h.seedLabel()

  const created = await h.command('create_release', {
    requestId: crypto.randomUUID(),
    title: 'Delete Release',
    slug: 'delete-release',
    content: 'Body',
    labelId,
    releaseDate: '2026-11-01T00:00:00.000Z',
    tags: ['Hip Hop'],
  })

  const releaseId = created.target.targetId

  const foreign = await h.command('create_release', {
    requestId: crypto.randomUUID(),
    title: 'Foreign Release',
    slug: 'foreign-release',
    content: 'Keep this release',
    labelId,
    releaseDate: '2026-11-02T00:00:00.000Z',
  })

  const noDelete = await h.tokenFor('owner', ['creator:write', 'offline_access'])

  const deleteOnly = await h.tokenFor('owner', ['content:delete', 'offline_access'])

  const deletion = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 0,
  }

  expect(await h.errorText('delete_release', deletion, noDelete.access_token)).toContain(
    'access_denied',
  )

  expect(await h.errorText('delete_release', deletion, deleteOnly.access_token)).toContain(
    'access_denied',
  )

  expect(await h.errorText('delete_release', deletion, h.other.access_token)).toContain(
    'access_denied',
  )

  expect(
    await h.errorText('delete_release', {
      ...deletion,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
    }),
  ).toContain('conflict')

  const deleted = await h.command('delete_release', deletion)

  expect(deleted).toMatchObject({
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 1, state: 'deleted' },
  })

  expect(await h.command('delete_release', deletion)).toMatchObject({
    replayed: true,
    target: deleted.target,
  })

  expect(await h.errorText('delete_release', { ...deletion, expectedRevision: 1 })).toContain(
    'conflict',
  )

  expect(
    await h.fixture.db.select().from(releasesTable).where(eq(releasesTable.id, releaseId)),
  ).toEqual([])

  expect(
    await h.fixture.db
      .select()
      .from(entityLabelsTable)
      .where(
        and(eq(entityLabelsTable.entityType, 'release'), eq(entityLabelsTable.entityId, releaseId)),
      ),
  ).toEqual([])

  expect(
    await h.fixture.db
      .select()
      .from(releasesTable)
      .where(eq(releasesTable.id, foreign.target.targetId)),
  ).toHaveLength(1)
})
