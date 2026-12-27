import { createHash } from 'node:crypto'

import { eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { audioArtists, audioCreators, audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import { readEntityLabels } from '@/db/labels'
import { Database } from '@/db/layer'
import { musicArtistsTable } from '@/db/music-entity.schema'
import { oauthResource } from '@/db/oauth.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { makeMcpRoutes } from '@/http/editorial-mcp.routes'
import { AuthLive } from '@/lib/auth'
import { MdxServiceLayer } from '@/lib/mdx'
import { composeMcpToolkits } from '@/mcp/server'
import { AudioServiceLayer } from '@/services/audio.service'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { RecordingEmailTransportLayer } from '@/services/email-transport.service'
import { PostServiceLayer } from '@/services/post.service'
import { ShowServiceLayer } from '@/services/show.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { PreparedMixAudio } from '../mix-upload/contracts'
import { MixUploadHandlersLive, MixUploadToolkit } from '../mix-upload/toolkit'
import { McpOperationStore, createMcpOperationStore, type JsonValue } from '../operations/store'
import {
  PreparedArtworkUpload,
  type PrepareArtworkUploadInput,
  ShowForEditResult,
} from './authoring-contracts'
import { CreatorCommandResult } from './contracts'
import { CreatorAuthoringHandlersLive, CreatorAuthoringToolkit } from './toolkit'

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
    'posts:read',
    'drafts:write',
    'micros:publish',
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
    AudioServiceLayer.pipe(Layer.provide(base)),
    ShowServiceLayer.pipe(Layer.provide(base)),
    PostServiceLayer.pipe(Layer.provide(base)),
    EditorialOAuthLive.pipe(Layer.provide(base)),
    AuthLive.pipe(Layer.provide(email), Layer.provide(base)),
  )

  const handlers = Layer.mergeAll(MixUploadHandlersLive, CreatorAuthoringHandlersLive)

  const app = HttpRouter.toWebHandler(
    makeMcpRoutes(composeMcpToolkits(MixUploadToolkit, CreatorAuthoringToolkit), handlers).pipe(
      Layer.provide(services),
      Layer.provide(HttpServer.layerServices),
    ),
    { disableLogger: true },
  )

  const call = async (
    name: string,
    input: JsonValue,
    accessToken: Redacted.Redacted = owner.access_token,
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
    Schema.Struct({ result: Schema.Struct({ structuredContent: CreatorCommandResult }) }),
  )

  const decodeArtwork = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedArtworkUpload }) }),
  )

  const decodeAudio = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedMixAudio }) }),
  )

  const decodeShow = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: ShowForEditResult }) }),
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

  const prepareAudio = async (name = 'replacement.mp3', content = 'replacement-audio') => {
    const audioBytes = bytes(content)

    const upload = {
      requestId: crypto.randomUUID(),
      fileName: name,
      contentType: 'audio/mpeg' as const,
      fileSize: audioBytes.length,
      contentMd5: md5(audioBytes),
    }

    const prepared = decodeAudio((await call('prepare_mix_audio_upload', upload)).body).result
      .structuredContent

    return { upload, prepared, bytes: audioBytes }
  }

  const prepareArtwork = async (
    name = 'cover.png',
    content = 'cover-bytes',
    actorToken = owner.access_token,
  ) => {
    const imageBytes = bytes(content)

    const input: typeof PrepareArtworkUploadInput.Type = {
      requestId: crypto.randomUUID(),
      fileName: name,
      contentType: 'image/png',
      fileSize: imageBytes.length,
      contentMd5: md5(imageBytes),
    }

    const prepared = decodeArtwork((await call('prepare_artwork_upload', input, actorToken)).body)
      .result.structuredContent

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
    prepareAudio,
    prepareArtwork,
    decodeArtwork,
    decodeShow,
    owner,
    [Symbol.asyncDispose]: async () => {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

test('update_mix_metadata applies full supported metadata with revision CAS, ownership and replay', async () => {
  await using h = await harness()
  const baseTime = 1_700_000_000_000
  const mixId = crypto.randomUUID()
  const foreignMixId = crypto.randomUUID()
  const showId = crypto.randomUUID()
  const artistId = `artist-${crypto.randomUUID()}`

  await h.fixture.db.insert(musicArtistsTable).values({
    id: artistId,
    name: 'Featured Artist',
    slug: artistId,
  })
  await h.fixture.db.insert(showsTable).values({
    id: showId,
    slug: 'metadata-show',
    title: 'Metadata Show',
    content: '',
    draft: true,
    createdAt: new Date(baseTime),
    updatedAt: new Date(baseTime),
  })
  await h.fixture.db.insert(showCreators).values({ showId, creatorId: 'owner' })
  await h.fixture.db.insert(audioTable).values([
    {
      id: mixId,
      slug: 'metadata-mix',
      title: 'Original Mix',
      description: 'Original description',
      content: 'Original body',
      type: 'mix',
      url: 'https://example.test/original.mp3',
      draft: true,
      revision: 0,
      createdAt: new Date(baseTime),
      updatedAt: new Date(baseTime),
    },
    {
      id: foreignMixId,
      slug: 'foreign-mix-metadata',
      title: 'Foreign',
      content: '',
      type: 'mix',
      url: 'https://example.test/foreign.mp3',
      draft: true,
      revision: 0,
      createdAt: new Date(baseTime),
      updatedAt: new Date(baseTime),
    },
  ])
  await h.fixture.db.insert(audioCreators).values([
    { audioId: mixId, creatorId: 'owner' },
    { audioId: foreignMixId, creatorId: 'other' },
  ])

  const input = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 0,
    title: 'Updated Mix',
    description: null,
    slug: 'metadata-mix-updated',
    tags: ['Hip-Hop', 'ambient'],
    artistIds: [artistId],
    creatorIds: ['owner'],
    showId,
    episodeNumber: 4,
  }

  const applied = await h.command('update_mix_metadata', input)
  expect(applied).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 1, state: 'unpublished' },
  })

  const [row] = await h.fixture.db.select().from(audioTable).where(eq(audioTable.id, mixId))
  expect(row).toMatchObject({
    title: 'Updated Mix',
    description: null,
    slug: 'metadata-mix-updated',
    content: 'Original body',
    showId,
    episodeNumber: 4,
    draft: true,
    revision: 1,
  })
  expect(row?.lastOperationId).toHaveLength(36)
  expect(
    await h.fixture.db.select().from(audioCreators).where(eq(audioCreators.audioId, mixId)),
  ).toEqual([{ audioId: mixId, creatorId: 'owner' }])
  expect(
    await h.fixture.db.select().from(audioArtists).where(eq(audioArtists.audioId, mixId)),
  ).toEqual([{ audioId: mixId, artistId, position: 0 }])
  expect(await readEntityLabels(h.fixture.db, 'audio', mixId)).toMatchObject({
    tags: ['hip hop', 'ambient'],
  })

  expect(await h.command('update_mix_metadata', input)).toMatchObject({
    replayed: true,
    target: applied.target,
  })
  expect(
    await h.errorText('update_mix_metadata', { ...input, title: 'Changed payload' }),
  ).toContain('conflict')
  expect(
    await h.errorText('update_mix_metadata', { ...input, requestId: crypto.randomUUID() }),
  ).toContain('conflict')

  const other = await h.tokenFor('other')
  expect(
    await h.errorText(
      'update_mix_metadata',
      { ...input, requestId: crypto.randomUUID(), expectedRevision: 1 },
      other.access_token,
    ),
  ).toContain('access_denied')
  expect(
    await h.errorText('update_mix_metadata', {
      ...input,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      url: 'https://example.test/raw-replacement.mp3',
    }),
  ).toContain('Invalid parameters')
  expect(
    (
      await h.fixture.db
        .select({ revision: audioTable.revision })
        .from(audioTable)
        .where(eq(audioTable.id, mixId))
    )[0],
  ).toEqual({ revision: 1 })
})

test('publish_mix rewrites private media, repairs failed copies on identical retry and preserves revision CAS', async () => {
  await using h = await harness()
  const baseTime = 1_700_100_000_000
  const mixId = crypto.randomUUID()
  const audioKey = 'private/owner/audio/release/track.mp3'
  const imageKey = 'private/owner/image/release/cover.png'
  const bannerKey = 'private/owner/image/release/banner.png'
  const assetUrl = (key: string) => `${h.fixture.config.urls.bucketRouter}/user-content/${key}`
  const publicKey = (key: string) => key.replace(/^private\//, 'public/')

  h.storage.put(audioKey, bytes('audio-bytes'), 'audio-receipt')
  h.storage.put(imageKey, bytes('cover-bytes'), 'cover-receipt')
  h.storage.put(bannerKey, bytes('banner-bytes'), 'banner-receipt')

  await h.fixture.db.insert(audioTable).values({
    id: mixId,
    slug: 'publish-mix',
    title: 'Publish Mix',
    content: 'Body',
    type: 'mix',
    url: assetUrl(audioKey),
    thumbnailUrl: assetUrl(imageKey),
    bannerImageUrl: assetUrl(bannerKey),
    draft: true,
    revision: 2,
    createdAt: new Date(baseTime),
    updatedAt: new Date(baseTime),
  })
  await h.fixture.db.insert(audioCreators).values({ audioId: mixId, creatorId: 'owner' })

  const input = {
    requestId: crypto.randomUUID(),
    target: { slug: 'publish-mix' },
    expectedRevision: 2,
  }

  h.storage.setFail(true)
  expect(await h.errorText('publish_mix', input)).toContain('unavailable')

  const [committed] = await h.fixture.db.select().from(audioTable).where(eq(audioTable.id, mixId))
  expect(committed).toMatchObject({
    draft: false,
    revision: 3,
    url: assetUrl(publicKey(audioKey)),
    thumbnailUrl: assetUrl(publicKey(imageKey)),
    bannerImageUrl: assetUrl(publicKey(bannerKey)),
  })
  expect(h.storage.copies).toEqual([])
  expect(h.storage.objects.has(publicKey(audioKey))).toBe(false)

  h.storage.setFail(false)
  const repaired = await h.command('publish_mix', input)
  expect(repaired).toMatchObject({
    status: 'applied',
    replayed: true,
    target: { kind: 'mix', targetId: mixId, revision: 3, state: 'published' },
  })
  expect(h.storage.objects.get(publicKey(audioKey))?.bytes).toEqual(bytes('audio-bytes'))
  expect(h.storage.objects.get(publicKey(imageKey))?.bytes).toEqual(bytes('cover-bytes'))
  expect(h.storage.objects.get(publicKey(bannerKey))?.bytes).toEqual(bytes('banner-bytes'))
  expect(h.storage.copies).toHaveLength(3)
  expect(await h.command('publish_mix', input)).toMatchObject({
    replayed: true,
    target: repaired.target,
  })
  expect(
    await h.errorText('publish_mix', {
      ...input,
      requestId: crypto.randomUUID(),
      expectedRevision: 3,
    }),
  ).toContain('conflict')
})

test('show authoring creates drafts, reads for edit, updates metadata, replaces staged artwork and publishes', async () => {
  await using h = await harness()

  const createInput = {
    requestId: crypto.randomUUID(),
    title: 'Night Shift',
    slug: 'night-shift',
    description: 'Original show description',
    content: 'Original **show** body',
    tags: ['Hip Hop'],
  }

  const created = await h.command('create_show', createInput)
  expect(created).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'show', revision: 0, state: 'unpublished' },
  })
  const showId = created.target.targetId
  expect(await h.command('create_show', createInput)).toMatchObject({
    replayed: true,
    target: created.target,
  })
  expect(
    await h.errorText('create_show', { ...createInput, requestId: crypto.randomUUID() }),
  ).toContain('conflict')

  const [stored] = await h.fixture.db.select().from(showsTable).where(eq(showsTable.id, showId))
  expect(stored).toMatchObject({
    title: 'Night Shift',
    slug: 'night-shift',
    description: 'Original show description',
    content: 'Original **show** body',
    draft: true,
    revision: 0,
  })
  expect(stored?.lastOperationId).toHaveLength(36)
  expect(
    await h.fixture.db.select().from(showCreators).where(eq(showCreators.showId, showId)),
  ).toEqual([{ showId, creatorId: 'owner' }])
  expect(await readEntityLabels(h.fixture.db, 'show', showId)).toMatchObject({
    tags: ['hip hop'],
  })

  const read = h.decodeShow(
    (await h.call('get_show_for_edit', { target: { slug: 'night-shift' } })).body,
  ).result.structuredContent

  expect(read.show).toMatchObject({
    id: showId,
    slug: 'night-shift',
    title: 'Night Shift',
    description: 'Original show description',
    content: 'Original **show** body',
    draft: true,
    revision: 0,
    tags: ['hip hop'],
    hostIds: ['owner'],
    thumbnailUrl: null,
    bannerImageUrl: null,
  })

  const otherToken = await h.tokenFor('other')
  expect(
    await h.errorText('get_show_for_edit', { target: { id: showId } }, otherToken.access_token),
  ).toContain('access_denied')

  const update = {
    requestId: crypto.randomUUID(),
    target: { slug: 'night-shift' },
    expectedRevision: 0,
    title: 'Night Shift Live',
    description: null,
    content: 'Updated **show** body',
    tags: ['ambient'],
    hostIds: ['owner', 'other'],
  }

  const updated = await h.command('update_show_metadata', update)
  expect(updated).toMatchObject({
    replayed: false,
    target: { kind: 'show', targetId: showId, revision: 1, state: 'unpublished' },
  })
  expect(await h.command('update_show_metadata', update)).toMatchObject({
    replayed: true,
    target: updated.target,
  })
  expect(
    await h.errorText('update_show_metadata', {
      ...update,
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
    }),
  ).toContain('conflict')

  const hosts = await h.fixture.db
    .select()
    .from(showCreators)
    .where(eq(showCreators.showId, showId))

  expect(hosts).toHaveLength(2)
  expect(hosts).toEqual(
    expect.arrayContaining([
      { showId, creatorId: 'owner' },
      { showId, creatorId: 'other' },
    ]),
  )

  const cover = await h.prepareArtwork('show-cover.png', 'show-cover-bytes')
  const banner = await h.prepareArtwork('show-banner.png', 'show-banner-bytes')

  const replayedCover = h.decodeArtwork((await h.call('prepare_artwork_upload', cover.input)).body)
    .result.structuredContent

  expect(replayedCover.upload).toMatchObject({
    assetId: cover.prepared.upload.assetId,
    key: cover.prepared.upload.key,
    bucket: cover.prepared.upload.bucket,
    publicUrl: cover.prepared.upload.publicUrl,
    headers: cover.prepared.upload.headers,
    expiresAt: cover.prepared.upload.expiresAt,
  })
  expect(replayedCover.upload.uploadUrl).toContain(encodeURIComponent(cover.prepared.upload.key))
  h.storage.put(
    cover.prepared.upload.key,
    cover.bytes,
    cover.prepared.upload.headers['x-amz-meta-artwork-receipt'] ?? '',
  )
  h.storage.put(
    banner.prepared.upload.key,
    banner.bytes,
    banner.prepared.upload.headers['x-amz-meta-artwork-receipt'] ?? '',
  )

  const replace = {
    requestId: crypto.randomUUID(),
    target: { id: showId },
    expectedRevision: 1,
    coverUpload: cover.input,
    bannerUpload: banner.input,
  }

  const replaced = await h.command('replace_show_artwork', replace)
  expect(replaced).toMatchObject({
    replayed: false,
    target: { kind: 'show', targetId: showId, revision: 2, state: 'unpublished' },
  })

  const [draftArtwork] = await h.fixture.db
    .select()
    .from(showsTable)
    .where(eq(showsTable.id, showId))

  expect(draftArtwork).toMatchObject({
    thumbnailUrl: cover.prepared.upload.publicUrl,
    bannerImageUrl: banner.prepared.upload.publicUrl,
  })

  const attached = await h.fixture.db
    .select()
    .from(uploadAssetsTable)
    .where(eq(uploadAssetsTable.attachedToId, showId))

  expect(attached).toHaveLength(2)
  expect(attached.every((asset) => asset.status === 'attached')).toBe(true)

  const published = await h.command('publish_show', {
    requestId: crypto.randomUUID(),
    target: { id: showId },
    expectedRevision: 2,
  })

  expect(published).toMatchObject({
    replayed: false,
    target: { kind: 'show', targetId: showId, revision: 3, state: 'published' },
  })
  const [liveShow] = await h.fixture.db.select().from(showsTable).where(eq(showsTable.id, showId))
  expect(liveShow?.draft).toBe(false)
  expect(liveShow?.thumbnailUrl).toContain('/user-content/public/')
  expect(liveShow?.bannerImageUrl).toContain('/user-content/public/')
  expect(h.storage.copies).toHaveLength(2)

  const otherRead = h.decodeShow(
    (await h.call('get_show_for_edit', { target: { id: showId } }, otherToken.access_token)).body,
  ).result.structuredContent

  expect(otherRead.show).toMatchObject({
    title: 'Night Shift Live',
    description: null,
    content: 'Updated **show** body',
    draft: false,
    revision: 3,
    tags: ['ambient'],
    hostIds: ['other', 'owner'],
    thumbnailUrl: expect.stringContaining('/user-content/public/'),
    bannerImageUrl: expect.stringContaining('/user-content/public/'),
  })
})

test('staged audio and artwork replacement verifies receipts, attaches assets and rejects raw URLs', async () => {
  await using h = await harness()
  const baseTime = 1_700_200_000_000
  const mixId = crypto.randomUUID()

  await h.fixture.db.insert(audioTable).values({
    id: mixId,
    slug: 'replace-mix',
    title: 'Replace Mix',
    content: 'Body',
    type: 'mix',
    url: 'https://example.test/old-audio.mp3',
    thumbnailUrl: 'https://example.test/old-cover.png',
    draft: true,
    revision: 0,
    createdAt: new Date(baseTime),
    updatedAt: new Date(baseTime),
  })
  await h.fixture.db.insert(audioCreators).values({ audioId: mixId, creatorId: 'owner' })

  const audio = await h.prepareAudio()
  expect(audio.prepared.upload.key).toMatch(/^private\/owner\/audio\//)
  expect(audio.prepared.upload.headers).toMatchObject({
    'content-type': 'audio/mpeg',
    'content-length': String(audio.bytes.length),
    'content-md5': audio.upload.contentMd5,
    'if-none-match': '*',
    'x-amz-meta-artwork-receipt': audio.prepared.upload.assetId,
  })

  const replaceAudio = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 0,
    upload: audio.upload,
  }

  expect(await h.errorText('replace_mix_audio', replaceAudio)).toContain('invalid_input')

  h.storage.put(audio.prepared.upload.key, audio.bytes, audio.prepared.upload.assetId)
  const replacedAudio = await h.command('replace_mix_audio', replaceAudio)
  expect(replacedAudio).toMatchObject({
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 1, state: 'unpublished' },
  })
  expect(await h.command('replace_mix_audio', replaceAudio)).toMatchObject({
    replayed: true,
    target: replacedAudio.target,
  })
  const [afterAudio] = await h.fixture.db.select().from(audioTable).where(eq(audioTable.id, mixId))
  expect(afterAudio).toMatchObject({
    url: `${h.fixture.config.urls.bucketRouter}/user-content/${audio.prepared.upload.key}`,
    revision: 1,
  })
  expect(
    await h.errorText('replace_mix_audio', {
      ...replaceAudio,
      requestId: crypto.randomUUID(),
      expectedRevision: 1,
      url: 'https://example.test/raw-replacement.mp3',
    }),
  ).toContain('Invalid parameters')

  const cover = await h.prepareArtwork('mix-cover.png', 'mix-cover-bytes')
  const banner = await h.prepareArtwork('mix-banner.png', 'mix-banner-bytes')
  expect(cover.prepared.upload.key).toMatch(/^private\/owner\/image\//)
  expect(cover.prepared.upload.headers).toMatchObject({
    'content-type': 'image/png',
    'content-length': String(cover.bytes.length),
    'content-md5': cover.input.contentMd5,
    'if-none-match': '*',
    'x-amz-meta-artwork-receipt': cover.prepared.upload.assetId,
  })

  const replaceArtwork = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 1,
    coverUpload: cover.input,
    bannerUpload: banner.input,
  }

  expect(await h.errorText('replace_mix_artwork', replaceArtwork)).toContain('invalid_input')

  h.storage.put(cover.prepared.upload.key, cover.bytes, 'wrong-receipt')
  h.storage.put(banner.prepared.upload.key, banner.bytes, banner.prepared.upload.assetId)
  expect(await h.errorText('replace_mix_artwork', replaceArtwork)).toContain('invalid_input')

  h.storage.put(cover.prepared.upload.key, cover.bytes, cover.prepared.upload.assetId)
  const replacedArtwork = await h.command('replace_mix_artwork', replaceArtwork)
  expect(replacedArtwork).toMatchObject({
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 2, state: 'unpublished' },
  })
  expect(await h.command('replace_mix_artwork', replaceArtwork)).toMatchObject({
    replayed: true,
    target: replacedArtwork.target,
  })

  const [afterArtwork] = await h.fixture.db
    .select()
    .from(audioTable)
    .where(eq(audioTable.id, mixId))

  expect(afterArtwork).toMatchObject({
    thumbnailUrl: cover.prepared.upload.publicUrl,
    bannerImageUrl: banner.prepared.upload.publicUrl,
    revision: 2,
  })

  const attached = await h.fixture.db
    .select()
    .from(uploadAssetsTable)
    .where(eq(uploadAssetsTable.attachedToId, mixId))

  expect(attached).toHaveLength(3)
  expect(attached.every((asset) => asset.status === 'attached')).toBe(true)

  const published = await h.command('publish_mix', {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 2,
  })

  expect(published).toMatchObject({
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 3, state: 'published' },
  })
  const [liveMix] = await h.fixture.db.select().from(audioTable).where(eq(audioTable.id, mixId))

  const publicUrl = (key: string) =>
    `${h.fixture.config.urls.bucketRouter}/user-content/${key.replace(/^private\//, 'public/')}`

  expect(liveMix).toMatchObject({
    url: publicUrl(audio.prepared.upload.key),
    thumbnailUrl: publicUrl(cover.prepared.upload.key),
    bannerImageUrl: publicUrl(banner.prepared.upload.key),
    draft: false,
  })
  expect(
    h.storage.objects.get(audio.prepared.upload.key.replace(/^private\//, 'public/'))?.bytes,
  ).toEqual(audio.bytes)
  expect(
    h.storage.objects.get(cover.prepared.upload.key.replace(/^private\//, 'public/'))?.bytes,
  ).toEqual(cover.bytes)
  expect(h.storage.copies).toHaveLength(3)

  const liveMetadata = await h.command('update_mix_metadata', {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 3,
    title: 'Published Replacement Mix',
  })

  expect(liveMetadata).toMatchObject({
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 4, state: 'published' },
  })
  expect(
    (
      await h.fixture.db
        .select({
          title: audioTable.title,
          draft: audioTable.draft,
          revision: audioTable.revision,
        })
        .from(audioTable)
        .where(eq(audioTable.id, mixId))
    )[0],
  ).toEqual({ title: 'Published Replacement Mix', draft: false, revision: 4 })
})
