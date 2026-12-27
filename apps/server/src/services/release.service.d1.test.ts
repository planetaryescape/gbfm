import { and, eq, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { readEntityLabels } from '@/db/labels'
import { DatabaseLayer, makeDatabaseClient } from '@/db/layer'
import { musicLabelCreatorsTable, musicLabelsTable } from '@/db/music-entity.schema'
import { releasesTable } from '@/db/release.schema'
import { ConflictError } from '@/errors'
import { CryptoLive } from '@/lib/crypto'
import { MdxServiceLayer } from '@/lib/mdx'
import { CommandAuthority } from '@/mcp/command-authority'
import { ConfigService, createConfig } from '@/services/config.service'
import { ReleaseService, ReleaseServiceLayer } from '@/services/release.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { withTestLayer } from '@/test/effect'
import { createMigratedD1Database } from '@/test/migrate-d1'

const imageKey = 'private/owner/image/race/cover.png'

const config = {
  ...createConfig(),
  urls: { ...createConfig().urls, bucketRouter: 'https://media.example.test' },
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

const harness = async () => {
  const resource = await createMigratedD1Database()
  const db = makeDatabaseClient(resource.database)
  const storage = memoryStorage()

  await db.insert(user).values({
    id: 'owner',
    name: 'Race Owner',
    email: 'race-owner@example.test',
  })
  await db
    .insert(musicLabelsTable)
    .values({ id: 'label', name: 'Race Label', slug: 'race-label', content: '' })
  await db.insert(musicLabelCreatorsTable).values({ labelId: 'label', creatorId: 'owner' })

  const deps = Layer.mergeAll(
    Layer.succeed(ConfigService, config),
    Layer.succeed(ObjectStoreClient, storage.store),
    MdxServiceLayer,
    CryptoLive,
    UploadAssetServiceLayer,
  )

  const layer = ReleaseServiceLayer.pipe(
    Layer.provide(deps),
    Layer.provide(DatabaseLayer(resource.database)),
  )

  const run = <A, E>(effect: Effect.Effect<A, E, ReleaseService>) =>
    Effect.runPromise(withTestLayer(effect, layer))

  const createRelease = async (slug: string) =>
    run(
      Effect.gen(function* () {
        return yield* (yield* ReleaseService).create(
          {
            title: 'Original release',
            slug,
            labelId: 'label',
            releaseDate: new Date('2026-01-01T00:00:00.000Z'),
            content: 'Original content',
            draft: true,
          },
          'owner',
          'user',
        )
      }),
    )

  return { resource, db, storage, layer, run, createRelease }
}

test('legacy release update rejects a stale snapshot without overwriting metadata or tags', async () => {
  const h = await harness()

  try {
    h.storage.put(imageKey, new TextEncoder().encode('cover'))
    const release = await h.createRelease('race-update')
    const pause = h.storage.pauseHead(imageKey)

    const stale = h.run(
      Effect.gen(function* () {
        return yield* Effect.flip(
          (yield* ReleaseService).update('race-update', 'owner', 'user', {
            thumbnailUrl: assetUrl(imageKey),
            tags: ['alpha'],
          }),
        )
      }),
    )

    await pause.started
    await h.run(
      Effect.gen(function* () {
        return yield* (yield* ReleaseService).update('race-update', 'owner', 'user', {
          title: 'Winner',
          tags: ['beta'],
        })
      }),
    )
    pause.release()

    expect(await stale).toBeInstanceOf(ConflictError)

    const [row] = await h.db.select().from(releasesTable).where(eq(releasesTable.id, release.id))

    expect(row).toMatchObject({
      title: 'Winner',
      content: 'Original content',
      thumbnailUrl: null,
      revision: 1,
    })
    expect(await readEntityLabels(h.db, 'release', release.id)).toMatchObject({ tags: ['beta'] })
  } finally {
    await h.resource.dispose()
  }
})

test('legacy release update fails SQL ownership after the snapshot is no longer authorized', async () => {
  const h = await harness()

  try {
    h.storage.put(imageKey, new TextEncoder().encode('cover'))
    const release = await h.createRelease('race-ownership')
    const pause = h.storage.pauseHead(imageKey)

    const stale = h.run(
      Effect.gen(function* () {
        return yield* Effect.flip(
          (yield* ReleaseService).update('race-ownership', 'owner', 'user', {
            thumbnailUrl: assetUrl(imageKey),
          }),
        )
      }),
    )

    await pause.started
    await h.db
      .delete(musicLabelCreatorsTable)
      .where(
        and(
          eq(musicLabelCreatorsTable.labelId, 'label'),
          eq(musicLabelCreatorsTable.creatorId, 'owner'),
        ),
      )
    pause.release()

    expect(await stale).toBeInstanceOf(ConflictError)

    const [row] = await h.db.select().from(releasesTable).where(eq(releasesTable.id, release.id))

    expect(row).toMatchObject({
      title: 'Original release',
      content: 'Original content',
      thumbnailUrl: null,
      revision: 0,
    })
  } finally {
    await h.resource.dispose()
  }
})

test('legacy release delete rejects a stale snapshot and removes neither release nor tags', async () => {
  const h = await harness()

  try {
    const release = await h.createRelease('race-delete')
    const gate = Promise.withResolvers<void>()
    const started = Promise.withResolvers<void>()

    const authority = CommandAuthority.of({
      checkpoint: () =>
        Effect.gen(function* () {
          started.resolve()
          yield* Effect.promise(() => gate.promise)

          return {
            actorId: 'owner',
            clientId: 'gbfm:session',
            resource: 'http://localhost/api',
            liveGuard: sql`1`,
          }
        }),
    })

    const deletion = Effect.runPromise(
      withTestLayer(
        Effect.gen(function* () {
          return yield* Effect.flip((yield* ReleaseService).delete('race-delete', 'owner', 'user'))
        }).pipe(Effect.provideService(CommandAuthority, authority)),
        h.layer,
      ),
    )

    await started.promise
    await h.run(
      Effect.gen(function* () {
        return yield* (yield* ReleaseService).update('race-delete', 'owner', 'user', {
          title: 'Winner',
          tags: ['beta'],
        })
      }),
    )
    gate.resolve()

    expect(await deletion).toBeInstanceOf(ConflictError)

    const [row] = await h.db.select().from(releasesTable).where(eq(releasesTable.id, release.id))

    expect(row).toMatchObject({ title: 'Winner', revision: 1 })
    expect(await readEntityLabels(h.db, 'release', release.id)).toMatchObject({ tags: ['beta'] })
  } finally {
    await h.resource.dispose()
  }
})
