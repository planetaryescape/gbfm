import {
  PresignImageUploadResponse,
  InitMultipartUploadResponse,
  PresignMultipartPartResponse,
} from '@gbfm/api/upload'
import { eq } from 'drizzle-orm'
import { Effect, Layer, Schema } from 'effect'
import { expect, test } from 'vitest'

import { Database } from '@/db/layer'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { ConfigService } from '@/services/config.service'
import { S3ServiceLayer } from '@/services/s3.service'
import {
  ObjectStoreClient,
  type ObjectStoreClient as ObjectStoreClientType,
} from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import {
  CHUNK_SIZE,
  MAX_AUDIO_SIZE,
  MAX_IMAGE_SIZE,
  PENDING_ASSET_EXPIRY_SECONDS,
} from '@/services/upload-policy'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'
import { createTestWebHandler } from '@/test/http-handler'

import { UploadService, UploadServiceLayer } from './upload.service'

const makeStorage = () => {
  const objects = new Map<
    string,
    { readonly bytes: Uint8Array; readonly metadata: Record<string, string> }
  >()

  const multipart = new Map<string, { readonly key: string; readonly expectedSize: number }>()
  const partsByUpload = new Map<string, Array<{ partNumber: number; etag: string; size: number }>>()
  const aborted = new Set<string>()
  let uploadCounter = 0
  let failPresign = false
  let failComplete = false

  const unexpected = () => Promise.reject(new Error('Unexpected storage operation in upload test'))

  const store: ObjectStoreClientType = {
    provider: 'r2',
    putObject: unexpected,
    presignPutObject: ({ key }) => {
      if (failPresign) {
        failPresign = false

        return Promise.reject(new Error('SECRET_STORAGE_FAILURE'))
      }

      return Promise.resolve(`https://storage.test/put/${key}`)
    },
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
    presignUploadPart: ({ key, uploadId, partNumber }) => {
      if (failPresign) {
        failPresign = false

        return Promise.reject(new Error('SECRET_STORAGE_FAILURE'))
      }

      return Promise.resolve(`https://storage.test/part/${key}/${uploadId}/${partNumber}`)
    },
    completeMultipartUpload: async ({ key, uploadId }) => {
      if (failComplete) {
        failComplete = false
        throw new Error('SECRET_STORAGE_FAILURE')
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
    failPresign: () => {
      failPresign = true
    },
    failComplete: () => {
      failComplete = true
    },
    setParts: (
      uploadId: string,
      parts: Array<{ partNumber: number; etag: string; size: number }>,
    ) => {
      partsByUpload.set(uploadId, parts)
    },
  }
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const storage = makeStorage()

  const config = {
    ...fixture.config,
    auth: {
      ...fixture.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  }

  const database = Layer.succeed(Database, fixture.db)

  const base = Layer.mergeAll(
    database,
    Layer.succeed(ConfigService, config),
    UploadAssetServiceLayer.pipe(Layer.provide(database)),
    S3ServiceLayer.pipe(Layer.provide(Layer.succeed(ObjectStoreClient, storage.store))),
  )

  const serviceLayer = UploadServiceLayer.pipe(Layer.provide(base))

  const run = <A, E>(effect: Effect.Effect<A, E, UploadService>) =>
    Effect.runPromise(withTestLayer(effect, serviceLayer))

  const result = <A, E>(effect: Effect.Effect<A, E, UploadService>) =>
    Effect.runPromise(withTestLayer(Effect.result(effect), serviceLayer))

  return { fixture, storage, config, run, result }
}

test('shared upload service owns image and multipart lifecycle checks and tracking', async () => {
  const { fixture, storage, run, result } = await setup()

  const image = await run(
    Effect.flatMap(UploadService, (service) =>
      service.presignImage('owner', {
        fileName: 'avatar.png',
        contentType: 'image/png',
        fileSize: 123,
      }),
    ),
  )

  expect(image).toMatchObject({
    uploadUrl: `https://storage.test/put/${image.key}`,
    publicUrl: `${fixture.config.urls.bucketRouter}/user-content/${image.key}`,
    expiresInSeconds: 300,
  })
  expect(image.key).toMatch(/^private\/owner\/image\/[0-9a-f-]+\/avatar\.png$/)
  expect(
    await fixture.db.select().from(uploadAssetsTable).where(eq(uploadAssetsTable.key, image.key)),
  ).toMatchObject([
    {
      userId: 'owner',
      key: image.key,
      bucket: fixture.config.buckets.userContent,
      assetType: 'image',
      status: 'pending',
      expectedSize: 123,
    },
  ])
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.presignImage('owner', {
          fileName: 'large.png',
          contentType: 'image/png',
          fileSize: MAX_IMAGE_SIZE + 1,
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'UploadTooLargeError')
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.initMultipartUpload('owner', {
          fileName: 'large.mp3',
          contentType: 'audio/mpeg',
          fileSize: MAX_AUDIO_SIZE + 1,
          fileType: 'audio',
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'UploadTooLargeError')

  const multipart = await run(
    Effect.flatMap(UploadService, (service) =>
      service.initMultipartUpload('owner', {
        fileName: 'mix.mp3',
        contentType: 'audio/mpeg',
        fileSize: 10,
        fileType: 'audio',
      }),
    ),
  )

  expect(multipart).toMatchObject({ chunkSize: CHUNK_SIZE })
  expect(multipart.key).toMatch(/^private\/owner\/multipart\/[0-9a-f-]+\/10\/audio_mix\.mp3$/)
  expect(
    await fixture.db
      .select()
      .from(uploadAssetsTable)
      .where(eq(uploadAssetsTable.key, multipart.key)),
  ).toMatchObject([
    {
      userId: 'owner',
      uploadId: multipart.uploadId,
      assetType: 'audio',
      status: 'pending',
      expectedSize: 10,
    },
  ])

  const [storedPending] = await fixture.db
    .select({ expiresAt: uploadAssetsTable.expiresAt })
    .from(uploadAssetsTable)
    .where(eq(uploadAssetsTable.key, multipart.key))

  expect(storedPending?.expiresAt.getTime()).toBeGreaterThan(
    Date.now() + (PENDING_ASSET_EXPIRY_SECONDS - 60) * 1000,
  )
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.presignMultipartPart('other', {
          key: multipart.key,
          uploadId: multipart.uploadId,
          partNumber: 1,
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'UploadValidationError')
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.presignMultipartPart('owner', {
          key: multipart.key,
          uploadId: multipart.uploadId,
          partNumber: 2,
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'UploadValidationError')

  const part = await run(
    Effect.flatMap(UploadService, (service) =>
      service.presignMultipartPart('owner', {
        key: multipart.key,
        uploadId: multipart.uploadId,
        partNumber: 1,
      }),
    ),
  )

  expect(part).toEqual({
    url: `https://storage.test/part/${multipart.key}/${multipart.uploadId}/1`,
    partNumber: 1,
    expiresInSeconds: 900,
  })
  expect(
    await run(
      Effect.flatMap(UploadService, (service) =>
        service.multipartUploadStatus('owner', {
          key: multipart.key,
          uploadId: multipart.uploadId,
        }),
      ),
    ),
  ).toEqual({ parts: [] })
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.multipartUploadStatus('other', {
          key: multipart.key,
          uploadId: multipart.uploadId,
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'UploadValidationError')

  storage.setParts(multipart.uploadId, [{ partNumber: 1, etag: 'etag-1', size: 10 }])
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.completeMultipartUpload('owner', {
          key: multipart.key,
          uploadId: multipart.uploadId,
          parts: [{ partNumber: 1, etag: 'wrong' }],
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'UploadValidationError')

  const completed = await run(
    Effect.flatMap(UploadService, (service) =>
      service.completeMultipartUpload('owner', {
        key: multipart.key,
        uploadId: multipart.uploadId,
        parts: [{ partNumber: 1, etag: 'etag-1' }],
      }),
    ),
  )

  expect(completed).toEqual({
    url: `${fixture.config.urls.bucketRouter}/user-content/${multipart.key}`,
    key: multipart.key,
  })
  expect(storage.objects.get(multipart.key)).toEqual({
    bytes: new Uint8Array(10),
    metadata: { 'expected-size': '10' },
  })
  expect(
    await fixture.db
      .select({ status: uploadAssetsTable.status })
      .from(uploadAssetsTable)
      .where(eq(uploadAssetsTable.key, multipart.key)),
  ).toEqual([{ status: 'uploaded' }])
  expect(
    await run(
      Effect.flatMap(UploadService, (service) =>
        service.completeMultipartUpload('owner', {
          key: multipart.key,
          uploadId: multipart.uploadId,
          parts: [{ partNumber: 1, etag: 'etag-1' }],
        }),
      ),
    ),
  ).toEqual(completed)

  const aborted = await run(
    Effect.flatMap(UploadService, (service) =>
      service.initMultipartUpload('owner', {
        fileName: 'abort.mp3',
        contentType: 'audio/mpeg',
        fileSize: 4,
        fileType: 'audio',
      }),
    ),
  )

  expect(
    await run(
      Effect.flatMap(UploadService, (service) =>
        service.abortMultipartUpload('owner', {
          key: aborted.key,
          uploadId: aborted.uploadId,
        }),
      ),
    ),
  ).toEqual({ ok: true })
  expect(storage.aborted.has(aborted.uploadId)).toBe(true)

  storage.failPresign()
  expect(
    await result(
      Effect.flatMap(UploadService, (service) =>
        service.presignImage('owner', {
          fileName: 'failure.png',
          contentType: 'image/png',
          fileSize: 5,
        }),
      ),
    ),
  ).toHaveProperty('failure._tag', 'S3Error')
  expect(
    await fixture.db.$client
      .prepare('DROP TABLE upload_assets')
      .run()
      .then(() =>
        run(
          Effect.flatMap(UploadService, (service) =>
            service.presignImage('owner', {
              fileName: 'best-effort.png',
              contentType: 'image/png',
              fileSize: 5,
            }),
          ),
        ),
      ),
  ).toMatchObject({ expiresInSeconds: 300 })
})

test('HTTP upload group preserves signatures and error behavior over the shared capability', async () => {
  const { fixture, storage, config } = await setup()

  const app = createTestWebHandler(
    fixture.db.$client,
    undefined,
    Layer.succeed(ObjectStoreClient, storage.store),
    undefined,
    Layer.succeed(ConfigService, config),
  )

  const request = (path: string, token: string | undefined, body: Schema.Json) => {
    const headers = new Headers({ 'content-type': 'application/json' })

    if (token) headers.set('authorization', `Bearer ${token}`)

    return app.handler(
      new Request(`http://localhost${path}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
      }),
    )
  }

  try {
    const unauthenticated = await request('/api/upload/image/presign', undefined, {
      fileName: 'avatar.png',
      contentType: 'image/png',
      fileSize: 12,
    })

    expect(unauthenticated.status).toBe(401)

    const imageResponse = await request('/api/upload/image/presign', 'owner-session-token', {
      fileName: 'avatar.png',
      contentType: 'image/png',
      fileSize: 12,
    })

    expect(imageResponse.status).toBe(200)
    const image = Schema.decodeUnknownSync(PresignImageUploadResponse)(await imageResponse.json())

    expect(image).toMatchObject({
      uploadUrl: `https://storage.test/put/${image.key}`,
      publicUrl: `${config.urls.bucketRouter}/user-content/${image.key}`,
      expiresInSeconds: 300,
    })
    expect(
      await fixture.db
        .select({ status: uploadAssetsTable.status })
        .from(uploadAssetsTable)
        .where(eq(uploadAssetsTable.key, image.key)),
    ).toEqual([{ status: 'pending' }])

    const tooLarge = await request('/api/upload/image/presign', 'owner-session-token', {
      fileName: 'large.png',
      contentType: 'image/png',
      fileSize: MAX_IMAGE_SIZE + 1,
    })

    expect(tooLarge.status).toBe(413)

    const foreignKey = await request('/api/upload/multipart/presign-part', 'owner-session-token', {
      key: 'other/multipart/00000000-0000-4000-8000-000000000000/10/audio_mix.mp3',
      uploadId: 'upload-foreign',
      partNumber: 1,
    })

    expect(foreignKey.status).toBe(400)

    const initResponse = await request('/api/upload/multipart/init', 'owner-session-token', {
      fileName: 'mix.mp3',
      contentType: 'audio/mpeg',
      fileSize: 10,
      fileType: 'audio',
    })

    expect(initResponse.status).toBe(200)
    const init = Schema.decodeUnknownSync(InitMultipartUploadResponse)(await initResponse.json())

    const partResponse = await request(
      '/api/upload/multipart/presign-part',
      'owner-session-token',
      {
        key: init.key,
        uploadId: init.uploadId,
        partNumber: 1,
      },
    )

    expect(partResponse.status).toBe(200)
    expect(
      Schema.decodeUnknownSync(PresignMultipartPartResponse)(await partResponse.json()),
    ).toEqual({
      url: `https://storage.test/part/${init.key}/${init.uploadId}/1`,
      partNumber: 1,
      expiresInSeconds: 900,
    })

    storage.failPresign()

    const storageFailure = await request('/api/upload/image/presign', 'owner-session-token', {
      fileName: 'failure.png',
      contentType: 'image/png',
      fileSize: 5,
    })

    expect(storageFailure.status).toBe(500)
    expect(await storageFailure.text()).not.toContain('SECRET_STORAGE_FAILURE')
  } finally {
    await app.dispose()
  }
})
