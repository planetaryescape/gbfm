import { eq, sql } from 'drizzle-orm'
import { Effect, Layer, Schema } from 'effect'
import { expect, test } from 'vitest'

import { Database } from '@/db/layer'
import {
  listeningCollectionsTable as collections,
  savedMixesTable as mixes,
  listeningMembershipsTable as memberships,
} from '@/db/listening.schema'
import { oauthAccessToken, oauthResource } from '@/db/oauth.schema'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'

import { CommandAuthority, makeOAuthCommandAuthority } from '../command-authority'
import { McpOperationStoreLayer } from '../operations/store'
import { ListeningCommandService, ListeningCommandServiceLive } from './commands'

test('persisted listener OAuth authority fences every command and rechecks original-result disclosure', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'listening:read listening:write offline_access'
  const clientId = await fixture.register(scopes)
  // Enable only this disposable fixture's policy; production scope policy is unchanged.
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await fixture.exchange(clientId, await fixture.authorize(clientId, 'reader', scopes))
    ).json(),
  )

  const principal = await Effect.runPromise(fixture.service.verify(tokens.access_token))

  const authority = await Effect.runPromise(
    makeOAuthCommandAuthority(tokens.access_token, principal).pipe(
      Effect.provideService(Database, fixture.db),
      Effect.provideService(ConfigService, fixture.config),
      Effect.provideService(EditorialOAuth, fixture.service),
    ),
  )

  const layer = ListeningCommandServiceLive.pipe(
    Layer.provide(Layer.succeed(Database, fixture.db)),
    Layer.provide(McpOperationStoreLayer(fixture.database)),
  )

  const run = <A, E>(
    program: Effect.Effect<A, E, ListeningCommandService | CommandAuthority>,
    credential = authority,
  ) =>
    Effect.runPromise(
      withTestLayer(program.pipe(Effect.provideService(CommandAuthority, credential)), layer),
    )

  const saveInput = {
    requestId: crypto.randomUUID(),
    url: 'https://soundcloud.com/oauth-listener/guard',
    title: 'Private',
  }

  const createInput = { requestId: crypto.randomUUID(), title: 'Private collection' }

  const batchInput = {
    requestId: crypto.randomUUID(),
    items: [
      { url: 'https://soundcloud.com/oauth-listener/batch', title: 'Private batch' },
      { url: 'https://soundcloud.com/oauth-listener/batch', title: 'Duplicate batch' },
    ],
  }

  const saved = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).saveMix(saveInput)
    }),
  )

  const created = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection(createInput)
    }),
  )

  expect(
    await run(
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).createCollection(createInput)
      }),
    ),
  ).toEqual(created)
  expect(principal.userId).toBe('reader')

  const deniedPublish = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).setListeningPublished({
      requestId: crypto.randomUUID(),
      mixId: saved.mixId,
      expectedVersion: saved.version,
      published: true,
    })
  })

  expect((await run(deniedPublish.pipe(Effect.flip))).code).toBe('access_denied')

  const deniedDelete = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).deleteSavedMix({
      requestId: crypto.randomUUID(),
      mixId: saved.mixId,
      expectedVersion: saved.version,
    })
  })

  expect((await run(deniedDelete.pipe(Effect.flip))).code).toBe('access_denied')

  const checkpoint = await Effect.runPromise(
    authority.checkpoint(['listening:read', 'listening:write']),
  )

  const before = await fixture.db.get(sql`select count(*) as receipts from mcp_operations`)
  await fixture.db.update(oauthAccessToken).set({ scopes: JSON.stringify(['listening:write']) })

  const replay = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).createCollection(createInput)
  })

  expect((await run(replay.pipe(Effect.flip))).code).toBe('access_denied')

  // Deliberately hold a previously valid checkpoint: only the live SQL predicate can reject these plans.
  const stale = CommandAuthority.of({ checkpoint: () => Effect.succeed(checkpoint) })

  const plans = Effect.gen(function* () {
    const commands = yield* ListeningCommandService

    return [
      commands.saveMix({ ...saveInput, requestId: crypto.randomUUID() }).pipe(Effect.asVoid),
      commands.saveMixes({ ...batchInput, requestId: crypto.randomUUID() }).pipe(Effect.asVoid),
      commands
        .createCollection({ requestId: crypto.randomUUID(), title: 'Cannot create' })
        .pipe(Effect.asVoid),
      commands
        .updateListeningNotes({
          requestId: crypto.randomUUID(),
          mixId: saved.mixId,
          expectedVersion: saved.version,
          notes: 'Cannot change',
        })
        .pipe(Effect.asVoid),
      commands
        .setListeningStatus({
          requestId: crypto.randomUUID(),
          mixId: saved.mixId,
          expectedVersion: saved.version,
          status: 'listened',
        })
        .pipe(Effect.asVoid),
      commands
        .updateCollection({
          requestId: crypto.randomUUID(),
          collectionId: created.collectionId,
          expectedVersion: created.version,
          description: 'Cannot change',
        })
        .pipe(Effect.asVoid),
      commands
        .setCollectionMembership({
          requestId: crypto.randomUUID(),
          collectionId: created.collectionId,
          mixId: saved.mixId,
          expectedVersion: created.version,
          included: true,
        })
        .pipe(Effect.asVoid),
      commands
        .updateListeningTitle({
          requestId: crypto.randomUUID(),
          mixId: saved.mixId,
          expectedVersion: saved.version,
          title: 'Cannot change',
        })
        .pipe(Effect.asVoid),
      commands
        .setListeningPublished({
          requestId: crypto.randomUUID(),
          mixId: saved.mixId,
          expectedVersion: saved.version,
          published: true,
        })
        .pipe(Effect.asVoid),
      commands
        .setCollectionPublished({
          requestId: crypto.randomUUID(),
          collectionId: created.collectionId,
          expectedVersion: created.version,
          published: true,
        })
        .pipe(Effect.asVoid),
      commands
        .deleteSavedMix({
          requestId: crypto.randomUUID(),
          mixId: saved.mixId,
          expectedVersion: saved.version,
        })
        .pipe(Effect.asVoid),
      commands
        .deleteCollection({
          requestId: crypto.randomUUID(),
          collectionId: created.collectionId,
          expectedVersion: created.version,
        })
        .pipe(Effect.asVoid),
    ]
  })

  for (const plan of await run(plans))
    expect((await run(plan.pipe(Effect.flip), stale)).code).toBe('conflict')
  expect(await fixture.db.get(sql`select count(*) as receipts from mcp_operations`)).toEqual(before)
  expect((await fixture.db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]).toMatchObject(
    { title: saveInput.title, notes: '', status: 'to-listen', published: false, revision: 1 },
  )
  expect(
    (
      await fixture.db.select().from(collections).where(eq(collections.id, created.collectionId))
    )[0],
  ).toMatchObject({ title: createInput.title, description: '', published: false, revision: 1 })
  expect(await fixture.db.select().from(memberships)).toEqual([])
  expect(
    await fixture.db
      .select()
      .from(mixes)
      .where(eq(mixes.url, 'https://soundcloud.com/oauth-listener/batch')),
  ).toEqual([])

  await fixture.db.update(oauthAccessToken).set({ scopes: JSON.stringify(principal.scopes) })
  expect(await run(replay)).toEqual(created)

  const batch = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).saveMixes(batchInput)
    }),
  )

  expect(batch).toEqual({ accepted: 2, unique: 1, duplicates: 1 })
  expect(
    await run(
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).saveMixes(batchInput)
      }),
    ),
  ).toEqual(batch)
  await fixture.db.update(oauthAccessToken).set({ revoked: new Date() })
  expect((await run(replay.pipe(Effect.flip))).code).toBe('access_denied')
  expect(
    (
      await run(
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).saveMixes(batchInput)
        }).pipe(Effect.flip),
      )
    ).code,
  ).toBe('access_denied')
}, 30_000)

test('persisted publish and delete grants allow lifecycle transitions, deletion fanout and post-transition replay', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'listening:read listening:write listening:publish listening:delete offline_access'
  const clientId = await fixture.register(scopes)
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await fixture.exchange(clientId, await fixture.authorize(clientId, 'reader', scopes))
    ).json(),
  )

  const principal = await Effect.runPromise(fixture.service.verify(tokens.access_token))

  const authority = await Effect.runPromise(
    makeOAuthCommandAuthority(tokens.access_token, principal).pipe(
      Effect.provideService(Database, fixture.db),
      Effect.provideService(ConfigService, fixture.config),
      Effect.provideService(EditorialOAuth, fixture.service),
    ),
  )

  const layer = ListeningCommandServiceLive.pipe(
    Layer.provide(Layer.succeed(Database, fixture.db)),
    Layer.provide(McpOperationStoreLayer(fixture.database)),
  )

  const run = <A, E>(program: Effect.Effect<A, E, ListeningCommandService | CommandAuthority>) =>
    Effect.runPromise(
      withTestLayer(program.pipe(Effect.provideService(CommandAuthority, authority)), layer),
    )

  const saved = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).saveMix({
        requestId: crypto.randomUUID(),
        url: 'https://soundcloud.com/oauth-listener/lifecycle',
        title: 'Lifecycle private',
      })
    }),
  )

  const publishRequest = crypto.randomUUID()

  const publish = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).setListeningPublished({
      requestId: publishRequest,
      mixId: saved.mixId,
      expectedVersion: saved.version,
      published: true,
    })
  })

  const published = await run(publish)
  expect(published.version).toBe('revision:2')
  expect(await run(publish)).toEqual(published)

  const retitled = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningTitle({
        requestId: crypto.randomUUID(),
        mixId: saved.mixId,
        expectedVersion: published.version,
        title: 'Published title',
      })
    }),
  )

  expect(retitled.version).toBe('revision:3')

  const created = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Lifecycle collection',
      })
    }),
  )

  const publishedCollection = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionPublished({
        requestId: crypto.randomUUID(),
        collectionId: created.collectionId,
        expectedVersion: created.version,
        published: true,
      })
    }),
  )

  expect(publishedCollection.version).toBe('revision:2')

  const membership = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionMembership({
        requestId: crypto.randomUUID(),
        collectionId: created.collectionId,
        mixId: saved.mixId,
        expectedVersion: publishedCollection.version,
        included: true,
      })
    }),
  )

  expect(membership.version).toBe('revision:3')

  const deleteRequest = crypto.randomUUID()

  const deleteMix = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).deleteSavedMix({
      requestId: deleteRequest,
      mixId: saved.mixId,
      expectedVersion: retitled.version,
    })
  })

  const deleted = await run(deleteMix)
  expect(deleted).toEqual({ mixId: saved.mixId, version: retitled.version, deleted: true })
  expect(await fixture.db.select().from(mixes).where(eq(mixes.id, saved.mixId))).toEqual([])
  expect(
    await fixture.db.select().from(memberships).where(eq(memberships.mixId, saved.mixId)),
  ).toEqual([])
  expect(
    (
      await fixture.db.select().from(collections).where(eq(collections.id, created.collectionId))
    )[0],
  ).toMatchObject({ revision: 4, lastOperationId: null, published: true })

  const receipts = await fixture.db.get(sql`select count(*) as receipts from mcp_operations`)
  expect(await run(deleteMix)).toEqual(deleted)
  expect(await fixture.db.get(sql`select count(*) as receipts from mcp_operations`)).toEqual(
    receipts,
  )
  expect(
    (
      await run(
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).deleteSavedMix({
            requestId: crypto.randomUUID(),
            mixId: saved.mixId,
            expectedVersion: retitled.version,
          })
        }).pipe(Effect.flip),
      )
    ).code,
  ).toBe('not_found')

  const deleteCollectionRequest = crypto.randomUUID()

  const deleteCollection = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).deleteCollection({
      requestId: deleteCollectionRequest,
      collectionId: created.collectionId,
      expectedVersion: 'revision:4',
    })
  })

  const deletedCollection = await run(deleteCollection)
  expect(deletedCollection).toEqual({
    collectionId: created.collectionId,
    version: 'revision:4',
    deleted: true,
  })
  expect(await run(deleteCollection)).toEqual(deletedCollection)
  expect(
    await fixture.db.select().from(collections).where(eq(collections.id, created.collectionId)),
  ).toEqual([])

  await fixture.db.update(oauthAccessToken).set({ revoked: new Date() })
  expect((await run(deleteMix.pipe(Effect.flip))).code).toBe('access_denied')
  expect((await run(deleteCollection.pipe(Effect.flip))).code).toBe('access_denied')
}, 30_000)

test('publish-only and delete-only listening grants remain independent for calls and discovery', async () => {
  await using fixture = await createEditorialOAuthFixture()

  const allScopes =
    'listening:read listening:write listening:publish listening:delete offline_access'

  const clientId = await fixture.register(allScopes)
  await fixture.db
    .update(oauthResource)
    .set({ allowedScopes: JSON.stringify(allScopes.split(' ')) })

  const layer = ListeningCommandServiceLive.pipe(
    Layer.provide(Layer.succeed(Database, fixture.db)),
    Layer.provide(McpOperationStoreLayer(fixture.database)),
  )

  const authorityFor = async (scope: string) => {
    const tokens = Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(clientId, await fixture.authorize(clientId, 'reader', scope))
      ).json(),
    )

    const principal = await Effect.runPromise(fixture.service.verify(tokens.access_token))

    return Effect.runPromise(
      makeOAuthCommandAuthority(tokens.access_token, principal).pipe(
        Effect.provideService(Database, fixture.db),
        Effect.provideService(ConfigService, fixture.config),
        Effect.provideService(EditorialOAuth, fixture.service),
      ),
    )
  }

  const run = <A, E>(
    authority: Awaited<ReturnType<typeof authorityFor>>,
    program: Effect.Effect<A, E, ListeningCommandService | CommandAuthority>,
  ) =>
    Effect.runPromise(
      withTestLayer(program.pipe(Effect.provideService(CommandAuthority, authority)), layer),
    )

  const publishOnly = await authorityFor(
    'listening:read listening:write listening:publish offline_access',
  )

  const publishMix = await run(
    publishOnly,
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).saveMix({
        requestId: crypto.randomUUID(),
        url: 'https://soundcloud.com/oauth-listener/publish-only',
        title: 'Publish only',
      })
    }),
  )

  const published = await run(
    publishOnly,
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setListeningPublished({
        requestId: crypto.randomUUID(),
        mixId: publishMix.mixId,
        expectedVersion: publishMix.version,
        published: true,
      })
    }),
  )

  expect(published.version).toBe('revision:2')

  const publishCollection = await run(
    publishOnly,
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Publish only collection',
      })
    }),
  )

  const publishedCollection = await run(
    publishOnly,
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionPublished({
        requestId: crypto.randomUUID(),
        collectionId: publishCollection.collectionId,
        expectedVersion: publishCollection.version,
        published: true,
      })
    }),
  )

  expect(publishedCollection.version).toBe('revision:2')

  expect(
    (
      await run(
        publishOnly,
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).deleteSavedMix({
            requestId: crypto.randomUUID(),
            mixId: publishMix.mixId,
            expectedVersion: published.version,
          })
        }).pipe(Effect.flip),
      )
    ).code,
  ).toBe('access_denied')
  expect(
    (
      await run(
        publishOnly,
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).deleteCollection({
            requestId: crypto.randomUUID(),
            collectionId: publishCollection.collectionId,
            expectedVersion: publishedCollection.version,
          })
        }).pipe(Effect.flip),
      )
    ).code,
  ).toBe('access_denied')
  expect(await fixture.db.select().from(mixes).where(eq(mixes.id, publishMix.mixId))).toHaveLength(
    1,
  )
  expect(
    await fixture.db
      .select()
      .from(collections)
      .where(eq(collections.id, publishCollection.collectionId)),
  ).toHaveLength(1)

  const deleteOnly = await authorityFor(
    'listening:read listening:write listening:delete offline_access',
  )

  const deleteMix = await run(
    deleteOnly,
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).saveMix({
        requestId: crypto.randomUUID(),
        url: 'https://soundcloud.com/oauth-listener/delete-only',
        title: 'Delete only',
      })
    }),
  )

  expect(
    (
      await run(
        deleteOnly,
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).setListeningPublished({
            requestId: crypto.randomUUID(),
            mixId: deleteMix.mixId,
            expectedVersion: deleteMix.version,
            published: true,
          })
        }).pipe(Effect.flip),
      )
    ).code,
  ).toBe('access_denied')
  expect(
    (await fixture.db.select().from(mixes).where(eq(mixes.id, deleteMix.mixId)))[0],
  ).toMatchObject({ published: false, revision: 1 })
  expect(
    await run(
      deleteOnly,
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).deleteSavedMix({
          requestId: crypto.randomUUID(),
          mixId: deleteMix.mixId,
          expectedVersion: deleteMix.version,
        })
      }),
    ),
  ).toEqual({ mixId: deleteMix.mixId, version: deleteMix.version, deleted: true })

  const deleteCollection = await run(
    deleteOnly,
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Delete only collection',
      })
    }),
  )

  expect(
    (
      await run(
        deleteOnly,
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).setCollectionPublished({
            requestId: crypto.randomUUID(),
            collectionId: deleteCollection.collectionId,
            expectedVersion: deleteCollection.version,
            published: true,
          })
        }).pipe(Effect.flip),
      )
    ).code,
  ).toBe('access_denied')
  expect(
    await run(
      deleteOnly,
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).deleteCollection({
          requestId: crypto.randomUUID(),
          collectionId: deleteCollection.collectionId,
          expectedVersion: deleteCollection.version,
        })
      }),
    ),
  ).toEqual({
    collectionId: deleteCollection.collectionId,
    version: deleteCollection.version,
    deleted: true,
  })
  expect(await fixture.db.select().from(mixes).where(eq(mixes.id, deleteMix.mixId))).toEqual([])
  expect(
    await fixture.db
      .select()
      .from(collections)
      .where(eq(collections.id, deleteCollection.collectionId)),
  ).toEqual([])
}, 30_000)
