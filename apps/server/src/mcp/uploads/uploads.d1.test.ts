import { McpPrincipal, type McpScope, OAuthClientId } from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import { eq } from 'drizzle-orm'
import { Effect, Layer, Schema } from 'effect'
import { expect, test } from 'vitest'

import { Database } from '@/db/layer'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { EditorialMcpSettings } from '@/mcp/model'
import { ConfigService } from '@/services/config.service'
import { S3ServiceLayer } from '@/services/s3.service'
import {
  ObjectStoreClient,
  type ObjectStoreClient as ObjectStoreClientType,
} from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { CHUNK_SIZE, MAX_AUDIO_SIZE, MAX_IMAGE_SIZE } from '@/services/upload-policy'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'

import { McpActor } from '../authorization'
import type { McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { UploadsMcpService, UploadsMcpServiceLayer } from './service'

interface StoredTestObject {
  readonly bytes: Uint8Array
  readonly metadata: Record<string, string>
}

const makeStorage = () => {
  const objects = new Map<string, StoredTestObject>()
  const multipart = new Map<string, { readonly key: string; readonly expectedSize: number }>()
  const partsByUpload = new Map<string, Array<{ partNumber: number; etag: string; size: number }>>()
  const aborted = new Set<string>()
  let uploadCounter = 0
  let failNextComplete = false
  let secretFailure = 'SECRET_STORAGE_FAILURE'

  const unexpected = () => Promise.reject(new Error('Unexpected storage operation in uploads test'))

  const store: ObjectStoreClientType = {
    provider: 'r2',
    putObject: unexpected,
    presignPutObject: ({ key }) => Promise.resolve(`https://storage.test/put/${key}`),
    deleteObject: unexpected,
    copyObject: unexpected,
    headObject: async (_bucket, key) => {
      const object = objects.get(key)

      return object ? { size: object.bytes.length, metadata: object.metadata } : null
    },
    listObjects: unexpected,
    listBuckets: unexpected,
    createMultipartUpload: async ({ key, expectedSize }) => {
      const uploadId = `upload-${++uploadCounter}`

      multipart.set(uploadId, { key, expectedSize })
      partsByUpload.set(uploadId, [])

      return uploadId
    },
    presignUploadPart: ({ uploadId, partNumber }) =>
      Promise.resolve(`https://storage.test/part/${uploadId}/${partNumber}`),
    completeMultipartUpload: async ({ key, uploadId }) => {
      if (failNextComplete) {
        failNextComplete = false
        throw new Error(secretFailure)
      }

      const upload = multipart.get(uploadId)

      if (!upload || upload.key !== key) throw new Error('Unknown multipart upload')

      objects.set(key, {
        bytes: new Uint8Array(upload.expectedSize),
        metadata: { 'expected-size': String(upload.expectedSize) },
      })
      multipart.delete(uploadId)
      partsByUpload.delete(uploadId)
    },
    abortMultipartUpload: async (_bucket, _key, uploadId) => {
      aborted.add(uploadId)
      multipart.delete(uploadId)
      partsByUpload.delete(uploadId)
    },
    listMultipartParts: async (_bucket, _key, uploadId) => {
      if (!multipart.has(uploadId)) throw new Error('Unknown multipart upload')

      return [...(partsByUpload.get(uploadId) ?? [])]
    },
  }

  return {
    store,
    objects,
    multipart,
    partsByUpload,
    aborted,
    failComplete: () => {
      failNextComplete = true
    },
    setSecretFailure: (value: string) => {
      secretFailure = value
    },
  }
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const storage = makeStorage()

  const endpoint = Schema.decodeUnknownSync(EditorialMcpSettings)({
    readScope: 'posts:read',
    environment: 'local',
    resourceUrl: fixture.config.mcp.resourceUrl,
    frontendUrl: fixture.config.urls.frontend,
  })

  const database = Layer.succeed(Database, fixture.db)

  const base = Layer.mergeAll(
    database,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
    Layer.succeed(EditorialMcpConfig, endpoint),
    Layer.succeed(ObjectStoreClient, storage.store),
    UploadAssetServiceLayer.pipe(Layer.provide(database)),
    S3ServiceLayer.pipe(Layer.provide(Layer.succeed(ObjectStoreClient, storage.store))),
  )

  const layer = UploadsMcpServiceLayer.pipe(Layer.provide(base))

  const principal = (userId: string, scopes: ReadonlyArray<McpScope>) =>
    Schema.decodeUnknownSync(McpPrincipal)({
      userId: Schema.decodeUnknownSync(UserId)(userId),
      clientId: Schema.decodeUnknownSync(OAuthClientId)('uploads-test-client'),
      scopes,
    })

  const result = <A, E>(
    effect: Effect.Effect<A, E, UploadsMcpService>,
    actor: typeof McpPrincipal.Type,
  ) =>
    Effect.runPromise(
      withTestLayer(Effect.result(effect).pipe(Effect.provideService(McpActor, actor)), layer),
    )

  const run = <A, E>(
    effect: Effect.Effect<A, E, UploadsMcpService>,
    actor: typeof McpPrincipal.Type,
  ) => Effect.runPromise(withTestLayer(effect.pipe(Effect.provideService(McpActor, actor)), layer))

  return { fixture, storage, principal, result, run }
}

test('stages owned image and multipart uploads with validation, history and completion verification', async () => {
  const { fixture, storage, principal, result, run } = await setup()
  const owner = principal('owner', ['assets:upload'])

  const image = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.prepareImageUpload({
        fileName: 'cover.png',
        contentType: 'image/png',
        fileSize: 1234,
      }),
    ),
    owner,
  )

  expect(image.upload).toMatchObject({
    uploadUrl: `https://storage.test/put/${image.upload.key}`,
    publicUrl: `${fixture.config.urls.bucketRouter}/user-content/${image.upload.key}`,
    expiresInSeconds: 300,
  })
  expect(image.upload.key).toMatch(/^private\/owner\/image\/[0-9a-f-]+\/cover\.png$/)

  const imageRows = await fixture.db
    .select()
    .from(uploadAssetsTable)
    .where(eq(uploadAssetsTable.key, image.upload.key))

  expect(imageRows).toMatchObject([
    {
      userId: 'owner',
      key: image.upload.key,
      bucket: fixture.config.buckets.userContent,
      assetType: 'image',
      status: 'pending',
      expectedSize: 1234,
    },
  ])
  expect(imageRows[0]?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 29 * 24 * 60 * 60 * 1000)

  const oversizedImage = {
    fileName: 'large.png',
    contentType: 'image/png',
    fileSize: MAX_IMAGE_SIZE + 1,
  }

  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) => service.prepareImageUpload(oversizedImage)),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')
  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.prepareImageUpload({
          fileName: '..',
          contentType: 'image/png',
          fileSize: 10,
        }),
      ),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  const multipart = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.initMultipartUpload({
        fileName: 'mix.mp3',
        contentType: 'audio/mpeg',
        fileSize: 10,
        fileType: 'audio',
      }),
    ),
    owner,
  )

  expect(multipart.upload).toMatchObject({
    key: expect.stringMatching(/^private\/owner\/multipart\/[0-9a-f-]+\/10\/audio_mix\.mp3$/),
    chunkSize: CHUNK_SIZE,
  })

  const multipartRows = await fixture.db
    .select()
    .from(uploadAssetsTable)
    .where(eq(uploadAssetsTable.key, multipart.upload.key))

  expect(multipartRows).toMatchObject([
    {
      userId: 'owner',
      key: multipart.upload.key,
      bucket: fixture.config.buckets.userContent,
      assetType: 'audio',
      uploadId: multipart.upload.uploadId,
      status: 'pending',
      expectedSize: 10,
    },
  ])
  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.initMultipartUpload({
          fileName: 'huge.mp3',
          contentType: 'audio/mpeg',
          fileSize: MAX_AUDIO_SIZE + 1,
          fileType: 'audio',
        }),
      ),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  const emptyStatus = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.getMultipartUploadStatus({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
      }),
    ),
    owner,
  )

  expect(emptyStatus.upload).toEqual({ key: multipart.upload.key, parts: [] })

  const part = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.presignMultipartPart({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
        partNumber: 1,
      }),
    ),
    owner,
  )

  expect(part.upload).toEqual({
    url: `https://storage.test/part/${multipart.upload.uploadId}/1`,
    partNumber: 1,
    expiresInSeconds: 900,
  })
  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.presignMultipartPart({
          key: multipart.upload.key,
          uploadId: multipart.upload.uploadId,
          partNumber: 2,
        }),
      ),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  storage.partsByUpload.set(multipart.upload.uploadId, [
    { partNumber: 1, etag: 'etag-1', size: 10 },
  ])

  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.completeMultipartUpload({
          key: multipart.upload.key,
          uploadId: multipart.upload.uploadId,
          parts: [{ partNumber: 1, etag: 'wrong-etag' }],
        }),
      ),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')
  expect(storage.objects.has(multipart.upload.key)).toBe(false)

  const completed = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.completeMultipartUpload({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
        parts: [{ partNumber: 1, etag: 'etag-1' }],
      }),
    ),
    owner,
  )

  expect(completed.upload).toEqual({
    url: `${fixture.config.urls.bucketRouter}/user-content/${multipart.upload.key}`,
    key: multipart.upload.key,
  })
  expect(storage.objects.get(multipart.upload.key)).toEqual({
    bytes: new Uint8Array(10),
    metadata: { 'expected-size': '10' },
  })
  expect(
    await fixture.db
      .select({ status: uploadAssetsTable.status })
      .from(uploadAssetsTable)
      .where(eq(uploadAssetsTable.key, multipart.upload.key)),
  ).toEqual([{ status: 'uploaded' }])

  expect(
    await run(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.completeMultipartUpload({
          key: multipart.upload.key,
          uploadId: multipart.upload.uploadId,
          parts: [{ partNumber: 1, etag: 'etag-1' }],
        }),
      ),
      owner,
    ),
  ).toEqual(completed)

  const second = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.initMultipartUpload({
        fileName: 'second.mp3',
        contentType: 'audio/mpeg',
        fileSize: 4,
        fileType: 'audio',
      }),
    ),
    owner,
  )

  expect(
    await run(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.abortMultipartUpload({
          key: second.upload.key,
          uploadId: second.upload.uploadId,
        }),
      ),
      owner,
    ),
  ).toMatchObject({ ok: true })
  expect(storage.aborted.has(second.upload.uploadId)).toBe(true)
  expect(
    await fixture.db
      .select({ status: uploadAssetsTable.status })
      .from(uploadAssetsTable)
      .where(eq(uploadAssetsTable.key, second.upload.key)),
  ).toEqual([{ status: 'pending' }])
})

test('enforces role, scope and owner isolation and fails closed on storage errors', async () => {
  const { fixture, storage, principal, result, run } = await setup()
  const owner = principal('owner', ['assets:upload'])
  const other = principal('other', ['assets:upload'])
  const reader = principal('reader', ['assets:upload'])
  const readonly = principal('owner', ['content:read'])

  const imageInput = { fileName: 'cover.png', contentType: 'image/png', fileSize: 12 }

  const owned = await run(
    Effect.flatMap(UploadsMcpService, (service) => service.prepareImageUpload(imageInput)),
    owner,
  )

  const multipart = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.initMultipartUpload({
        fileName: 'mix.mp3',
        contentType: 'audio/mpeg',
        fileSize: 4,
        fileType: 'audio',
      }),
    ),
    owner,
  )

  const expectInvalid = async <A>(effect: Effect.Effect<A, McpToolError, UploadsMcpService>) => {
    expect(await result(effect, other)).toHaveProperty('failure.code', 'invalid_input')
  }

  await expectInvalid(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.presignMultipartPart({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
        partNumber: 1,
      }),
    ),
  )
  await expectInvalid(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.completeMultipartUpload({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
        parts: [{ partNumber: 1, etag: 'etag-1' }],
      }),
    ),
  )
  await expectInvalid(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.abortMultipartUpload({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
      }),
    ),
  )
  await expectInvalid(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.getMultipartUploadStatus({
        key: multipart.upload.key,
        uploadId: multipart.upload.uploadId,
      }),
    ),
  )

  expect(storage.objects.size).toBe(0)
  expect(storage.aborted.size).toBe(0)
  expect(storage.multipart.size).toBe(1)

  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) => service.prepareImageUpload(imageInput)),
      reader,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) => service.prepareImageUpload(imageInput)),
      readonly,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.getMultipartUploadStatus({ key: 'not-a-key', uploadId: 'upload' }),
      ),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  const extraField = { ...imageInput, userId: 'other' }
  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) => service.prepareImageUpload(extraField)),
      owner,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  storage.partsByUpload.set(multipart.upload.uploadId, [{ partNumber: 1, etag: 'etag-1', size: 4 }])
  storage.failComplete()
  storage.setSecretFailure('SECRET_STORAGE_FAILURE')

  expect(
    await result(
      Effect.flatMap(UploadsMcpService, (service) =>
        service.completeMultipartUpload({
          key: multipart.upload.key,
          uploadId: multipart.upload.uploadId,
          parts: [{ partNumber: 1, etag: 'etag-1' }],
        }),
      ),
      owner,
    ),
  ).toHaveProperty('failure.code', 'unavailable')
  expect(JSON.stringify(await fixture.db.select().from(uploadAssetsTable))).not.toContain(
    'SECRET_STORAGE_FAILURE',
  )

  await fixture.db.$client.prepare('DROP TABLE upload_assets').run()

  const afterLifecycleFailure = await run(
    Effect.flatMap(UploadsMcpService, (service) =>
      service.prepareImageUpload({ ...imageInput, fileName: 'after.png' }),
    ),
    owner,
  )

  expect(afterLifecycleFailure.upload.key).not.toBe(owned.upload.key)
})
