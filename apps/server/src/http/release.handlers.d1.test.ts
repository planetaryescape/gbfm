import { eq } from 'drizzle-orm'
import { Layer } from 'effect'
import { expect, test } from 'vitest'

import { user, session } from '@/db/auth.schema'
import { readEntityLabels } from '@/db/labels'
import { makeDatabaseClient } from '@/db/layer'
import { musicLabelCreatorsTable, musicLabelsTable } from '@/db/music-entity.schema'
import { releasesTable } from '@/db/release.schema'
import { ConfigService, createConfig } from '@/services/config.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { createTestWebHandler } from '@/test/http-handler'
import { createMigratedD1Database } from '@/test/migrate-d1'

const imageKey = 'private/owner/image/http-race/cover.png'

const baseConfig = createConfig()

const config = {
  ...baseConfig,
  urls: { ...baseConfig.urls, bucketRouter: 'https://media.example.test' },
  auth: {
    ...baseConfig.auth,
    betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
  },
}

const assetUrl = (key: string) => `${config.urls.bucketRouter}/user-content/${key}`

const memoryStorage = () => {
  const objects = new Map<string, Uint8Array>()
  const headGate = Promise.withResolvers<void>()
  const headStarted = Promise.withResolvers<void>()
  let pausedKey: string | undefined
  const unused = () => Promise.reject(new Error('Unexpected storage operation'))

  const store: ObjectStoreClient = {
    provider: 'r2',
    putObject: unused,
    presignPutObject: unused,
    deleteObject: unused,
    listObjects: unused,
    listBuckets: unused,
    createMultipartUpload: unused,
    presignUploadPart: unused,
    completeMultipartUpload: unused,
    abortMultipartUpload: unused,
    listMultipartParts: unused,
    copyObject: async (_bucket, source, destination) => {
      const body = objects.get(source)

      if (body === undefined) throw new Error('Missing source object')

      objects.set(destination, body)
    },
    headObject: async (_bucket, key) => {
      if (pausedKey === key) {
        pausedKey = undefined
        headStarted.resolve()
        await headGate.promise
      }

      const body = objects.get(key)

      return body === undefined ? null : { size: body.length, metadata: {} }
    },
  }

  return {
    store,
    put: (key: string, body: Uint8Array) => objects.set(key, body),
    pauseHead: (key: string) => {
      pausedKey = key

      return { started: headStarted.promise, release: () => headGate.resolve() }
    },
  }
}

interface ReleaseHttpUpdateBody {
  readonly title?: string
  readonly thumbnailUrl?: string
  readonly tags?: ReadonlyArray<string>
}

const setup = async () => {
  const resource = await createMigratedD1Database()
  const db = makeDatabaseClient(resource.database)
  const storage = memoryStorage()

  await db.insert(user).values({
    id: 'owner',
    name: 'Release Owner',
    email: 'release-owner@example.test',
  })
  await db.insert(session).values({
    id: 'owner-session',
    token: 'owner-session-token',
    userId: 'owner',
    expiresAt: new Date(Date.now() + 3_600_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  })
  await db
    .insert(musicLabelsTable)
    .values({ id: 'label', name: 'Release Label', slug: 'release-label', content: '' })
  await db.insert(musicLabelCreatorsTable).values({ labelId: 'label', creatorId: 'owner' })

  const web = createTestWebHandler(
    resource.database,
    undefined,
    Layer.succeed(ObjectStoreClient, storage.store),
    undefined,
    Layer.succeed(ConfigService, config),
  )

  const request = (slug: string, method: 'PATCH' | 'DELETE', body?: ReleaseHttpUpdateBody) =>
    web.handler(
      new Request(`http://localhost/api/content/releases/${slug}`, {
        method,
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer owner-session-token',
        },
        ...(body === undefined ? undefined : { body: JSON.stringify(body) }),
      }),
    )

  return { resource, db, storage, web, request }
}

test('legacy release HTTP update maps a stale snapshot to 409 without overwriting later edits', async () => {
  const h = await setup()

  try {
    h.storage.put(imageKey, new TextEncoder().encode('cover'))
    await h.db.insert(releasesTable).values({
      id: 'http-race-release',
      title: 'Original',
      slug: 'http-race-release',
      content: 'Original content',
      labelId: 'label',
      releaseDate: new Date('2026-01-01T00:00:00.000Z'),
      draft: true,
      revision: 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    })
    const pause = h.storage.pauseHead(imageKey)

    const staleRequest = h.request('http-race-release', 'PATCH', {
      thumbnailUrl: assetUrl(imageKey),
      tags: ['alpha'],
    })

    await pause.started

    const winner = await h.request('http-race-release', 'PATCH', {
      title: 'Winner',
      tags: ['beta'],
    })

    expect(winner.status).toBe(200)
    pause.release()
    const stale = await staleRequest

    expect(stale.status).toBe(409)

    const [row] = await h.db
      .select()
      .from(releasesTable)
      .where(eq(releasesTable.id, 'http-race-release'))

    expect(row).toMatchObject({
      title: 'Winner',
      content: 'Original content',
      thumbnailUrl: null,
      revision: 1,
    })
    expect(await readEntityLabels(h.db, 'release', 'http-race-release')).toMatchObject({
      tags: ['beta'],
    })
  } finally {
    await h.web.dispose()
    await h.resource.dispose()
  }
})

test('legacy release HTTP delete maps a stale snapshot to 409 and keeps the release', async () => {
  const h = await setup()

  try {
    await h.db.insert(releasesTable).values({
      id: 'http-delete-release',
      title: 'Delete race',
      slug: 'http-delete-release',
      content: 'Content',
      labelId: 'label',
      releaseDate: new Date('2026-01-01T00:00:00.000Z'),
      draft: true,
      revision: Number.MAX_SAFE_INTEGER,
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const response = await h.request('http-delete-release', 'DELETE')

    expect(response.status).toBe(409)
    expect(
      await h.db
        .select({ id: releasesTable.id })
        .from(releasesTable)
        .where(eq(releasesTable.id, 'http-delete-release')),
    ).toHaveLength(1)
  } finally {
    await h.web.dispose()
    await h.resource.dispose()
  }
})
