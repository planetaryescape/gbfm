import { and, eq, inArray, sql } from 'drizzle-orm'
import { Clock, Effect, Layer, Result, Schema } from 'effect'
import { TestClock } from 'effect/testing'
import { beforeAll, expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  listeningCollectionsTable as collections,
  listeningMembershipsTable as memberships,
  savedMixesTable as mixes,
} from '@/db/listening.schema'
import {
  deleteListeningItem,
  editListeningMix,
  publicListeningCollectionPage,
  setListeningMembership,
  writeListeningCollection,
} from '@/services/listening.service'
import { DatabaseTestLayer, db, d1 } from '@/test/database'
import { withTestLayer } from '@/test/effect'

import { CommandAuthority } from '../command-authority'
import type { McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { McpOperationStoreLayer } from '../operations/store'
import { ListeningCommandService, ListeningCommandServiceLive } from './commands'
import { listeningTestSessionAuthority } from './test-session'

const owner = 'l1-command-owner'

const other = 'l1-command-other'

const config = Schema.decodeUnknownSync(EditorialMcpSettings)({
  readScope: 'posts:read',
  environment: 'test',
  resourceUrl: 'https://fixture.test/mcp',
  frontendUrl: 'https://fixture.test',
})

const layer = ListeningCommandServiceLive.pipe(
  Layer.provideMerge(DatabaseTestLayer),
  Layer.provide(McpOperationStoreLayer(d1)),
  Layer.provide(Layer.succeed(EditorialMcpConfig, config)),
)

const actor = (userId = owner) => userId

const run = <A, E>(
  program: Effect.Effect<A, E, ListeningCommandService | CommandAuthority>,
  identity = actor(),
) =>
  Effect.runPromise(
    withTestLayer(
      Effect.gen(function* () {
        const authority = yield* listeningTestSessionAuthority(identity)

        return yield* program.pipe(Effect.provideService(CommandAuthority, authority))
      }),
      layer,
    ),
  )

const denied = <A>(
  program: Effect.Effect<A, McpToolError, ListeningCommandService | CommandAuthority>,
  identity = actor(),
) => run(Effect.flip(program), identity)

const save = (url: string, requestId = crypto.randomUUID()) =>
  Effect.gen(function* () {
    const commands = yield* ListeningCommandService

    return yield* commands.saveMix({ requestId, url, title: 'Original title' })
  })

const saveMixes = (
  items: ReadonlyArray<{ readonly url: string; readonly title: string }>,
  requestId = crypto.randomUUID(),
) =>
  Effect.gen(function* () {
    const commands = yield* ListeningCommandService

    return yield* commands.saveMixes({ requestId, items })
  })

beforeAll(async () => {
  await db
    .insert(user)
    .values(
      [owner, other].map((id) => ({ id, name: id, email: `${id}@example.test`, role: 'user' })),
    )
  await db.insert(session).values(
    [owner, other].map((id) => ({
      id: `${id}-session`,
      token: `${id}-token`,
      userId: id,
      expiresAt: new Date(Date.now() + 3600000),
      updatedAt: new Date(),
    })),
  )
})

test('commands fail closed when no request-scoped credential authority is provided', async () => {
  const result = await Effect.runPromise(
    withTestLayer(save('https://soundcloud.com/l1-command/no-authority').pipe(Effect.flip), layer),
  )

  expect(result.code).toBe('access_denied')
  expect(
    await db
      .select()
      .from(mixes)
      .where(eq(mixes.url, 'https://soundcloud.com/l1-command/no-authority')),
  ).toEqual([])
})

test('save_mixes commits one full-batch receipt, preserves duplicate order and rejects changed retries and bounds', async () => {
  const requestId = crypto.randomUUID()
  const urlA = 'https://soundcloud.com/l1-command/batch-first'
  const urlB = 'https://www.youtube.com/watch?v=BATCHYT0001'
  const firstItem = { url: `${urlA}/`, title: '  First batch title  ' }
  const duplicateItem = { url: urlA, title: 'Later duplicate title' }
  const youtubeItem = { url: urlB, title: 'YouTube batch' }
  const batch = saveMixes([firstItem, duplicateItem, youtubeItem], requestId)
  const [first, second] = await Promise.all([run(batch), run(batch)])

  expect(first).toEqual({ accepted: 3, unique: 2, duplicates: 1 })
  expect(second).toEqual(first)

  const rows = await db
    .select()
    .from(mixes)
    .where(and(eq(mixes.userId, owner), inArray(mixes.url, [urlA, urlB])))

  expect(rows).toHaveLength(2)
  expect(rows.find((row) => row.url === urlA)).toMatchObject({
    title: 'First batch title',
    notes: '',
    status: 'to-listen',
    published: false,
    revision: 1,
  })
  expect(rows.find((row) => row.url === urlB)?.title).toBe('YouTube batch')
  expect(JSON.stringify(first)).not.toContain('First batch title')

  for (const changedItems of [
    [{ ...firstItem, title: 'Changed title' }, duplicateItem, youtubeItem],
    [duplicateItem, firstItem, youtubeItem],
  ])
    expect((await denied(saveMixes(changedItems, requestId))).code).toBe('conflict')

  const beforeInvalid = await db.get(sql`select count(*) as receipts from mcp_operations`)

  for (const items of [
    [],
    Array.from({ length: 201 }, (_, index) => ({
      url: `https://soundcloud.com/l1-command/oversize-${index}`,
      title: `Oversize ${index}`,
    })),
    [{ url: 'https://soundcloud.com/l1-command/blank-title', title: '   ' }],
    [{ url: 'https://soundcloud.com/l1-command', title: 'Missing slug' }],
    [{ url: 'https://evil.example/l1-command/bad', title: 'Unsupported host' }],
  ])
    expect((await denied(saveMixes(items))).code).toBe('invalid_input')

  const longUrl = `https://soundcloud.com/${'a'.repeat(200)}/${'b'.repeat(200)}`

  const oversized = Array.from({ length: 200 }, () => ({
    url: longUrl,
    title: '€'.repeat(300),
  }))

  expect((await denied(saveMixes(oversized))).code).toBe('invalid_input')
  expect(await db.get(sql`select count(*) as receipts from mcp_operations`)).toEqual(beforeInvalid)
  expect(
    await db
      .select()
      .from(mixes)
      .where(eq(mixes.url, 'https://soundcloud.com/l1-command/blank-title')),
  ).toEqual([])
  expect(
    await db
      .select()
      .from(mixes)
      .where(eq(mixes.url, 'https://soundcloud.com/l1-command/oversize-0')),
  ).toEqual([])

  const maxItems = Array.from({ length: 200 }, (_, index) => ({
    url: `https://soundcloud.com/l1-command/max-${index}`,
    title: `Max ${index}`,
  }))

  expect(await run(saveMixes(maxItems))).toEqual({ accepted: 200, unique: 200, duplicates: 0 })
  expect(
    await db
      .select({ url: mixes.url })
      .from(mixes)
      .where(
        and(
          eq(mixes.userId, owner),
          inArray(mixes.url, [
            'https://soundcloud.com/l1-command/max-0',
            'https://soundcloud.com/l1-command/max-199',
          ]),
        ),
      ),
  ).toHaveLength(2)
}, 30_000)

test('save_mixes preserves existing rows, isolates owners and denies replay after target deletion', async () => {
  const existingUrl = 'https://soundcloud.com/l1-command/batch-existing'
  const newUrl = 'https://soundcloud.com/l1-command/batch-new'
  const existing = await run(save(existingUrl))

  const noted = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningNotes({
        requestId: crypto.randomUUID(),
        mixId: existing.mixId,
        expectedVersion: existing.version,
        notes: 'Keep existing notes',
      })
    }),
  )

  const listened = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setListeningStatus({
        requestId: crypto.randomUUID(),
        mixId: existing.mixId,
        expectedVersion: noted.version,
        status: 'listened',
      })
    }),
  )

  const batchRequest = crypto.randomUUID()

  const batch = await run(
    saveMixes(
      [
        { url: existingUrl, title: 'Must not overwrite' },
        { url: newUrl, title: 'New batch save' },
      ],
      batchRequest,
    ),
  )

  expect(batch).toEqual({ accepted: 2, unique: 2, duplicates: 0 })

  const [ownerExisting] = await db
    .select()
    .from(mixes)
    .where(and(eq(mixes.userId, owner), eq(mixes.url, existingUrl)))

  const [ownerNew] = await db
    .select()
    .from(mixes)
    .where(and(eq(mixes.userId, owner), eq(mixes.url, newUrl)))

  expect(ownerExisting).toMatchObject({
    title: 'Original title',
    notes: 'Keep existing notes',
    status: 'listened',
    published: false,
    revision: 3,
  })
  expect(ownerNew?.title).toBe('New batch save')

  const ownerRowBeforeOther = await db
    .select()
    .from(mixes)
    .where(and(eq(mixes.userId, owner), eq(mixes.url, existingUrl)))

  expect(
    await run(
      saveMixes([
        { url: existingUrl, title: 'Other owner copy' },
        { url: newUrl, title: 'Other owner new' },
      ]),
      actor(other),
    ),
  ).toEqual({ accepted: 2, unique: 2, duplicates: 0 })
  expect(
    await db
      .select()
      .from(mixes)
      .where(and(eq(mixes.userId, owner), eq(mixes.url, existingUrl))),
  ).toEqual(ownerRowBeforeOther)
  expect(
    await db
      .select()
      .from(mixes)
      .where(and(eq(mixes.userId, other), eq(mixes.url, existingUrl))),
  ).toMatchObject([{ title: 'Other owner copy' }])

  expect(
    await run(
      saveMixes(
        [
          { url: existingUrl, title: 'Must not overwrite' },
          { url: newUrl, title: 'New batch save' },
        ],
        batchRequest,
      ),
    ),
  ).toEqual(batch)

  if (!ownerNew) throw new Error('Expected new batch row')

  await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).deleteSavedMix({
        requestId: crypto.randomUUID(),
        mixId: ownerNew.id,
        expectedVersion: 'revision:1',
      })
    }),
  )
  expect(
    (
      await denied(
        saveMixes(
          [
            { url: existingUrl, title: 'Must not overwrite' },
            { url: newUrl, title: 'New batch save' },
          ],
          batchRequest,
        ),
      )
    ).code,
  ).toBe('access_denied')
  expect(listened.version).toBe('revision:3')
}, 30_000)

test('save_mixes rolls back full batch and receipt when session authority expires mid-batch', async () => {
  const requestId = crypto.randomUUID()
  const firstUrl = 'https://soundcloud.com/l1-command/session-batch-first'
  const secondUrl = 'https://soundcloud.com/l1-command/session-batch-second'
  const before = await db.get(sql`select count(*) as receipts from mcp_operations`)

  await db.run(sql`CREATE TRIGGER l1_test_batch_session_loss AFTER INSERT ON saved_mixes
    WHEN NEW.last_operation_id IS NOT NULL BEGIN
      UPDATE session SET expires_at = 0 WHERE user_id = NEW.user_id;
    END`)

  try {
    expect(
      (
        await denied(
          saveMixes(
            [
              { url: firstUrl, title: 'First session batch' },
              { url: secondUrl, title: 'Second session batch' },
            ],
            requestId,
          ),
        )
      ).code,
    ).toBe('conflict')
    expect(
      await db
        .select()
        .from(mixes)
        .where(inArray(mixes.url, [firstUrl, secondUrl])),
    ).toEqual([])
    expect(await db.get(sql`select count(*) as receipts from mcp_operations`)).toEqual(before)
  } finally {
    await db.run(sql`DROP TRIGGER l1_test_batch_session_loss`)
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() + 3_600_000) })
      .where(eq(session.id, `${owner}-session`))
  }
}, 30_000)

test('six commands preserve private state, original replay and CAS across split notes/status edits', async () => {
  const requestId = crypto.randomUUID()
  const url = 'https://soundcloud.com/l1-command/first'

  const [saved, replayed] = await Promise.all([
    run(save(url, requestId)),
    run(save(url, requestId)),
  ])

  expect(replayed).toEqual(saved)
  expect(saved.version).toBe('revision:1')
  expect(
    await db
      .select()
      .from(mixes)
      .where(and(eq(mixes.userId, owner), eq(mixes.url, url))),
  ).toHaveLength(1)
  const noteRequest = crypto.randomUUID()

  const note = Effect.gen(function* () {
    const commands = yield* ListeningCommandService

    return yield* commands.updateListeningNotes({
      requestId: noteRequest,
      mixId: saved.mixId,
      expectedVersion: saved.version,
      notes: 'PRIVATE notes',
    })
  })

  const noted = await run(note)
  expect(noted.version).toBe('revision:2')

  const listened = await run(
    Effect.gen(function* () {
      const commands = yield* ListeningCommandService

      return yield* commands.setListeningStatus({
        requestId: crypto.randomUUID(),
        mixId: saved.mixId,
        expectedVersion: noted.version,
        status: 'listened',
      })
    }),
  )

  expect(listened.version).toBe('revision:3')
  expect(await run(note)).toEqual(noted)
  expect(
    (
      await denied(
        Effect.gen(function* () {
          const commands = yield* ListeningCommandService

          return yield* commands.updateListeningNotes({
            requestId: noteRequest,
            mixId: saved.mixId,
            expectedVersion: saved.version,
            notes: 'Changed retry',
          })
        }),
      )
    ).code,
  ).toBe('conflict')
  const duplicate = await run(save(url))
  expect(duplicate).toEqual(listened)
  const [row] = await db.select().from(mixes).where(eq(mixes.id, saved.mixId))
  expect(row).toMatchObject({
    title: 'Original title',
    notes: 'PRIVATE notes',
    status: 'listened',
    published: false,
    revision: 3,
  })
  expect(JSON.stringify(noted)).not.toContain('PRIVATE')

  const edits = ['one', 'two'].map((notes) =>
    Effect.gen(function* () {
      const commands = yield* ListeningCommandService

      return yield* commands.updateListeningNotes({
        requestId: crypto.randomUUID(),
        mixId: saved.mixId,
        expectedVersion: listened.version,
        notes,
      })
    }).pipe(Effect.result),
  )

  const competing = await Promise.all(edits.map((effect) => run(effect)))
  expect(competing.filter(Result.isSuccess)).toHaveLength(1)
  expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]?.revision).toBe(4)

  const collectionRequest = crypto.randomUUID()

  const create = Effect.gen(function* () {
    const commands = yield* ListeningCommandService

    return yield* commands.createCollection({
      requestId: collectionRequest,
      title: 'Private collection',
      description: 'Original description',
    })
  })

  const [created, retried] = await Promise.all([run(create), run(create)])
  expect(retried).toEqual(created)

  const updated = await run(
    Effect.gen(function* () {
      const commands = yield* ListeningCommandService

      return yield* commands.updateCollection({
        requestId: crypto.randomUUID(),
        collectionId: created.collectionId,
        expectedVersion: created.version,
        description: '',
      })
    }),
  )

  expect(updated.version).toBe('revision:2')
  expect(
    (await db.select().from(collections).where(eq(collections.id, created.collectionId)))[0],
  ).toMatchObject({ title: 'Private collection', description: '', published: false, revision: 2 })
  expect(await run(create)).toEqual(created)
}, 30_000)

test('old include retries never undo newer removal; foreign writes fail and owned published edits preserve visibility', async () => {
  const saved = await run(save('https://soundcloud.com/l1-command/membership'))
  const foreign = await run(save('https://soundcloud.com/l1-command/foreign'), actor(other))

  const created = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Membership',
      })
    }),
  )

  const includeRequest = crypto.randomUUID()

  const membership = (
    included: boolean,
    expectedVersion: string,
    requestId = crypto.randomUUID(),
    mixId = saved.mixId,
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionMembership({
        requestId,
        collectionId: created.collectionId,
        mixId,
        included,
        expectedVersion,
      })
    })

  const included = await run(membership(true, created.version, includeRequest))
  const removed = await run(membership(false, included.version))
  expect(removed.version).toBe('revision:3')
  expect(await run(membership(true, created.version, includeRequest))).toEqual(included)
  expect(
    await db.select().from(memberships).where(eq(memberships.collectionId, created.collectionId)),
  ).toEqual([])
  expect((await denied(membership(true, included.version))).code).toBe('conflict')
  expect(
    (await denied(membership(true, removed.version, crypto.randomUUID(), foreign.mixId))).code,
  ).toBe('not_found')
  const noop = await run(membership(false, removed.version))
  expect(noop.version).toBe('revision:4')
  await db
    .update(mixes)
    .set({ published: true, revision: 2, lastOperationId: null })
    .where(eq(mixes.id, saved.mixId))
  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).updateListeningNotes({
            requestId: crypto.randomUUID(),
            mixId: saved.mixId,
            expectedVersion: 'revision:2',
            notes: 'Foreign edit',
          })
        }),
        actor(other),
      )
    ).code,
  ).toBe('not_found')
  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).updateListeningNotes({
            requestId: crypto.randomUUID(),
            mixId: saved.mixId,
            expectedVersion: 'revision:1',
            notes: 'Stale edit',
          })
        }),
      )
    ).code,
  ).toBe('conflict')

  const publishedEdit = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningNotes({
        requestId: crypto.randomUUID(),
        mixId: saved.mixId,
        expectedVersion: 'revision:2',
        notes: 'Published edit',
      })
    }),
  )

  expect(publishedEdit.version).toBe('revision:3')
  expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]).toMatchObject({
    notes: 'Published edit',
    published: true,
    revision: 3,
  })
  const publishedMembership = await run(membership(true, noop.version))
  expect(publishedMembership.version).toBe('revision:5')
  expect(
    (await db.select().from(collections).where(eq(collections.id, created.collectionId)))[0],
  ).toMatchObject({ published: false, revision: 5 })
}, 30_000)

test('replays recheck live account and stored target, and expired create never creates a replacement', async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const clock = yield* TestClock.make()

        const program = Effect.gen(function* () {
          const commands = yield* ListeningCommandService
          const input = { requestId: crypto.randomUUID(), title: 'Expires once' }
          yield* clock.setTime(1000)
          const created = yield* commands.createCollection(input)
          yield* clock.setTime(1000 + 86_400_000 - 1)
          expect(yield* commands.createCollection(input)).toEqual(created)
          yield* clock.setTime(1000 + 86_400_000)
          expect((yield* Effect.flip(commands.createCollection(input))).code).toBe('expired')
          yield* clock.setTime(1000 + 86_400_001)
          expect((yield* Effect.flip(commands.createCollection(input))).code).toBe('expired')
          expect(
            yield* Effect.promise(() =>
              db.select().from(collections).where(eq(collections.id, created.collectionId)),
            ),
          ).toHaveLength(1)
        })

        const authority = yield* listeningTestSessionAuthority(owner).pipe(
          Effect.provideService(Database, db),
        )

        yield* withTestLayer(
          program.pipe(
            Effect.provideService(CommandAuthority, authority),
            Effect.provideService(Clock.Clock, clock),
          ),
          layer,
        )
      }),
    ),
  )

  const input = { requestId: crypto.randomUUID(), title: 'Delete then replay' }

  const create = Effect.gen(function* () {
    return yield* (yield* ListeningCommandService).createCollection(input)
  })

  const created = await run(create)
  await db.delete(collections).where(eq(collections.id, created.collectionId))
  expect((await denied(create)).code).toBe('access_denied')
  const bannedRequest = crypto.randomUUID()
  const saved = await run(save('https://soundcloud.com/l1-command/banned', bannedRequest))
  await db.update(user).set({ banned: true }).where(eq(user.id, owner))

  try {
    expect(
      (await denied(save('https://soundcloud.com/l1-command/banned', bannedRequest))).code,
    ).toBe('access_denied')
    expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]?.revision).toBe(1)
  } finally {
    await db.update(user).set({ banned: false }).where(eq(user.id, owner))
  }
}, 30_000)

test('browser writers and MCP share revisions, publication guards and deletion fanout', async () => {
  const saved = await run(save('https://soundcloud.com/l1-command/browser-race'))

  const created = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Browser race',
      })
    }),
  )

  const browser = <A, E>(effect: Effect.Effect<A, E, Database | CommandAuthority>) =>
    Effect.runPromise(
      withTestLayer(
        Effect.gen(function* () {
          const authority = yield* listeningTestSessionAuthority(owner)

          return yield* effect.pipe(Effect.provideService(CommandAuthority, authority))
        }),
        DatabaseTestLayer,
      ),
    )

  const noteInput = {
    requestId: crypto.randomUUID(),
    mixId: saved.mixId,
    expectedVersion: saved.version,
    notes: 'MCP winner',
  }

  const browserEdit = {
    expectedVersion: saved.version,
    title: 'Browser title',
    notes: 'Browser notes',
    status: 'listening' as const,
    published: false,
  }

  const [mcp, form] = await Promise.all([
    run(
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).updateListeningNotes(noteInput)
      }).pipe(Effect.result),
    ),
    browser(editListeningMix(owner, saved.mixId, browserEdit).pipe(Effect.result)),
  ])

  expect(Result.isSuccess(mcp)).not.toBe(Result.isSuccess(form))
  const [row] = await db.select().from(mixes).where(eq(mixes.id, saved.mixId))
  expect(row?.revision).toBe(2)
  expect(row?.notes).toBe(Result.isSuccess(mcp) ? 'MCP winner' : 'Browser notes')

  await browser(
    editListeningMix(owner, saved.mixId, {
      ...browserEdit,
      expectedVersion: 'revision:2',
      published: true,
    }),
  )

  const publishedEdit = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningNotes({
        ...noteInput,
        requestId: crypto.randomUUID(),
        expectedVersion: 'revision:3',
      })
    }),
  )

  expect(publishedEdit.version).toBe('revision:4')
  expect(await run(save('https://soundcloud.com/l1-command/browser-race'))).toEqual({
    mixId: saved.mixId,
    version: 'revision:4',
  })
  expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]).toMatchObject({
    notes: 'MCP winner',
    published: true,
    revision: 4,
  })

  await browser(
    setListeningMembership(owner, created.collectionId, saved.mixId, true, created.version),
  )
  await browser(
    writeListeningCollection(
      owner,
      {
        title: 'Browser metadata',
        description: '',
        published: false,
        expectedVersion: 'revision:2',
      },
      created.collectionId,
    ),
  )
  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).updateCollection({
            requestId: crypto.randomUUID(),
            collectionId: created.collectionId,
            expectedVersion: 'revision:2',
            title: 'Stale MCP',
          })
        }),
      )
    ).code,
  ).toBe('conflict')
  await browser(deleteListeningItem(owner, saved.mixId, 'mix', 'revision:4'))
  expect(
    await db.select().from(memberships).where(eq(memberships.collectionId, created.collectionId)),
  ).toEqual([])
  expect(
    (await db.select().from(collections).where(eq(collections.id, created.collectionId)))[0],
  ).toMatchObject({ title: 'Browser metadata', revision: 4, lastOperationId: null })
  expect(
    (
      await browser(
        writeListeningCollection(
          owner,
          {
            title: 'Stale browser',
            description: '',
            published: false,
            expectedVersion: 'revision:3',
          },
          created.collectionId,
        ).pipe(Effect.flip),
      )
    ).reason,
  ).toBe('conflict')
}, 30_000)

test('title, publication, published edits, membership and deletion keep revisions, fanout and replay safety', async () => {
  const saved = await run(save('https://soundcloud.com/l1-command/lifecycle'))
  const second = await run(save('https://soundcloud.com/l1-command/lifecycle-second'))

  const created = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Lifecycle',
        description: 'Original',
      })
    }),
  )

  const membership = (
    included: boolean,
    expectedVersion: string,
    mixId = saved.mixId,
    requestId = crypto.randomUUID(),
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionMembership({
        requestId,
        collectionId: created.collectionId,
        mixId,
        expectedVersion,
        included,
      })
    })

  const included = await run(membership(true, created.version))
  expect(included.version).toBe('revision:2')

  const titleRequest = crypto.randomUUID()

  const updateTitle = (
    requestId = titleRequest,
    expectedVersion = saved.version,
    title = '  Renamed  ',
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningTitle({
        requestId,
        mixId: saved.mixId,
        expectedVersion,
        title,
      })
    })

  const titled = await run(updateTitle())
  expect(titled).toEqual({ mixId: saved.mixId, version: 'revision:2' })
  expect(await run(updateTitle())).toEqual(titled)
  expect((await denied(updateTitle(titleRequest, saved.version, 'Changed'))).code).toBe('conflict')
  expect((await denied(updateTitle(crypto.randomUUID(), saved.version, 'Stale'))).code).toBe(
    'conflict',
  )
  expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]).toMatchObject({
    title: 'Renamed',
    notes: '',
    status: 'to-listen',
    published: false,
    revision: 2,
  })

  const publishRequest = crypto.randomUUID()

  const publishMix = (
    requestId = publishRequest,
    expectedVersion = titled.version,
    published = true,
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setListeningPublished({
        requestId,
        mixId: saved.mixId,
        expectedVersion,
        published,
      })
    })

  const published = await run(publishMix())
  expect(published).toEqual({ mixId: saved.mixId, version: 'revision:3' })
  expect(await run(publishMix())).toEqual(published)
  expect((await denied(publishMix(crypto.randomUUID(), titled.version, false))).code).toBe(
    'conflict',
  )

  const notesRequest = crypto.randomUUID()

  const notesOnPublished = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningNotes({
        requestId: notesRequest,
        mixId: saved.mixId,
        expectedVersion: published.version,
        notes: 'Public notes',
      })
    }),
  )

  expect(notesOnPublished.version).toBe('revision:4')

  const titleOnPublished = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateListeningTitle({
        requestId: crypto.randomUUID(),
        mixId: saved.mixId,
        expectedVersion: notesOnPublished.version,
        title: 'Public title',
      })
    }),
  )

  expect(titleOnPublished.version).toBe('revision:5')

  const statusOnPublished = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setListeningStatus({
        requestId: crypto.randomUUID(),
        mixId: saved.mixId,
        expectedVersion: titleOnPublished.version,
        status: 'listening',
      })
    }),
  )

  expect(statusOnPublished.version).toBe('revision:6')
  expect(
    await run(
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).updateListeningNotes({
          requestId: notesRequest,
          mixId: saved.mixId,
          expectedVersion: published.version,
          notes: 'Public notes',
        })
      }),
    ),
  ).toEqual(notesOnPublished)
  expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]).toMatchObject({
    title: 'Public title',
    notes: 'Public notes',
    status: 'listening',
    published: true,
    revision: 6,
  })

  const publishCollectionRequest = crypto.randomUUID()

  const publishCollection = (
    requestId = publishCollectionRequest,
    expectedVersion = included.version,
    published = true,
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionPublished({
        requestId,
        collectionId: created.collectionId,
        expectedVersion,
        published,
      })
    })

  const publishedCollection = await run(publishCollection())
  expect(publishedCollection.version).toBe('revision:3')
  expect(await run(publishCollection())).toEqual(publishedCollection)

  const addedSecond = await run(membership(true, publishedCollection.version, second.mixId))
  expect(addedSecond.version).toBe('revision:4')

  const publicBefore = await Effect.runPromise(
    withTestLayer(
      publicListeningCollectionPage(created.collectionId, { limit: 20, offset: 0 }),
      DatabaseTestLayer,
    ),
  )

  expect(publicBefore.mixes.map((mix) => mix.id)).toEqual([saved.mixId])

  const unpublishRequest = crypto.randomUUID()

  const unpublishMix = () =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setListeningPublished({
        requestId: unpublishRequest,
        mixId: saved.mixId,
        expectedVersion: statusOnPublished.version,
        published: false,
      })
    })

  const unpublished = await run(unpublishMix())
  expect(unpublished).toEqual({ mixId: saved.mixId, version: 'revision:7' })
  expect(await run(unpublishMix())).toEqual(unpublished)
  expect((await db.select().from(mixes).where(eq(mixes.id, saved.mixId)))[0]).toMatchObject({
    title: 'Public title',
    notes: 'Public notes',
    status: 'listening',
    published: false,
    revision: 7,
  })

  const collectionEditRequest = crypto.randomUUID()

  const editCollection = (
    requestId = collectionEditRequest,
    expectedVersion = addedSecond.version,
    title = 'Public collection title',
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).updateCollection({
        requestId,
        collectionId: created.collectionId,
        expectedVersion,
        title,
        description: 'Changed',
      })
    })

  const editedCollection = await run(editCollection())
  expect(editedCollection.version).toBe('revision:5')
  expect(await run(editCollection())).toEqual(editedCollection)
  expect(
    (await denied(editCollection(crypto.randomUUID(), addedSecond.version, 'Stale'))).code,
  ).toBe('conflict')
  expect(
    (await db.select().from(collections).where(eq(collections.id, created.collectionId)))[0],
  ).toMatchObject({
    title: 'Public collection title',
    description: 'Changed',
    published: true,
    revision: 5,
  })

  const removedSecond = await run(membership(false, editedCollection.version, second.mixId))
  expect(removedSecond.version).toBe('revision:6')
  expect((await db.select().from(mixes).where(eq(mixes.id, second.mixId)))[0]).toMatchObject({
    published: false,
    revision: 1,
  })

  const deleteMixRequest = crypto.randomUUID()

  const deleteSavedMix = (
    requestId = deleteMixRequest,
    expectedVersion = unpublished.version,
    mixId = saved.mixId,
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).deleteSavedMix({
        requestId,
        mixId,
        expectedVersion,
      })
    })

  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* deleteSavedMix(crypto.randomUUID(), second.version, second.mixId)
        }),
        actor(other),
      )
    ).code,
  ).toBe('not_found')
  expect((await db.select().from(mixes).where(eq(mixes.id, second.mixId)))[0]).toMatchObject({
    revision: 1,
  })

  const deletedMix = await run(deleteSavedMix())
  expect(deletedMix).toEqual({
    mixId: saved.mixId,
    version: unpublished.version,
    deleted: true,
  })
  expect(await db.select().from(mixes).where(eq(mixes.id, saved.mixId))).toEqual([])
  expect(await db.select().from(memberships).where(eq(memberships.mixId, saved.mixId))).toEqual([])
  expect(
    (await db.select().from(collections).where(eq(collections.id, created.collectionId)))[0],
  ).toMatchObject({ revision: 7, lastOperationId: null, published: true })
  expect(await run(deleteSavedMix())).toEqual(deletedMix)
  expect((await denied(deleteSavedMix(crypto.randomUUID(), unpublished.version))).code).toBe(
    'not_found',
  )
  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* (yield* ListeningCommandService).updateListeningNotes({
            requestId: notesRequest,
            mixId: saved.mixId,
            expectedVersion: published.version,
            notes: 'Public notes',
          })
        }),
      )
    ).code,
  ).toBe('access_denied')

  const readdedSecond = await run(membership(true, 'revision:7', second.mixId))
  expect(readdedSecond.version).toBe('revision:8')

  const deleteCollectionRequest = crypto.randomUUID()

  const deleteCollection = (
    requestId = deleteCollectionRequest,
    expectedVersion = readdedSecond.version,
  ) =>
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).deleteCollection({
        requestId,
        collectionId: created.collectionId,
        expectedVersion,
      })
    })

  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* deleteCollection(crypto.randomUUID(), readdedSecond.version)
        }),
        actor(other),
      )
    ).code,
  ).toBe('not_found')

  const deletedCollection = await run(deleteCollection())
  expect(deletedCollection).toEqual({
    collectionId: created.collectionId,
    version: readdedSecond.version,
    deleted: true,
  })
  expect(
    await db.select().from(collections).where(eq(collections.id, created.collectionId)),
  ).toEqual([])
  expect(
    await db.select().from(memberships).where(eq(memberships.collectionId, created.collectionId)),
  ).toEqual([])
  expect((await db.select().from(mixes).where(eq(mixes.id, second.mixId)))[0]).toMatchObject({
    revision: 1,
  })
  expect(await run(deleteCollection())).toEqual(deletedCollection)
  expect((await denied(deleteCollection(crypto.randomUUID(), readdedSecond.version))).code).toBe(
    'not_found',
  )

  const overflowCollection = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).createCollection({
        requestId: crypto.randomUUID(),
        title: 'Overflow guard',
      })
    }),
  )

  const overflowMembership = await run(
    Effect.gen(function* () {
      return yield* (yield* ListeningCommandService).setCollectionMembership({
        requestId: crypto.randomUUID(),
        collectionId: overflowCollection.collectionId,
        mixId: second.mixId,
        expectedVersion: overflowCollection.version,
        included: true,
      })
    }),
  )

  expect(overflowMembership.version).toBe('revision:2')
  await db
    .update(collections)
    .set({ revision: Number.MAX_SAFE_INTEGER })
    .where(eq(collections.id, overflowCollection.collectionId))

  expect(
    (
      await denied(
        Effect.gen(function* () {
          return yield* deleteSavedMix(crypto.randomUUID(), second.version, second.mixId)
        }),
      )
    ).code,
  ).toBe('conflict')
  expect((await db.select().from(mixes).where(eq(mixes.id, second.mixId)))[0]).toMatchObject({
    revision: 1,
  })
  expect(
    (
      await db.select().from(collections).where(eq(collections.id, overflowCollection.collectionId))
    )[0],
  ).toMatchObject({ revision: Number.MAX_SAFE_INTEGER })
  expect(
    await db
      .select()
      .from(memberships)
      .where(eq(memberships.collectionId, overflowCollection.collectionId)),
  ).toHaveLength(1)
}, 30_000)

test('session loss after a browser claim rolls back membership and deletion fanout atomically', async () => {
  for (const kind of ['membership', 'deletion'] as const) {
    const saved = await run(save(`https://soundcloud.com/l1-command/session-loss-${kind}`))

    const created = await run(
      Effect.gen(function* () {
        return yield* (yield* ListeningCommandService).createCollection({
          requestId: crypto.randomUUID(),
          title: `Session loss ${kind}`,
        })
      }),
    )

    if (kind === 'deletion')
      await db
        .insert(memberships)
        .values({ collectionId: created.collectionId, mixId: saved.mixId })

    const snapshot = async () => ({
      mix: await db.select().from(mixes).where(eq(mixes.id, saved.mixId)),
      collection: await db
        .select()
        .from(collections)
        .where(eq(collections.id, created.collectionId)),
      memberships: await db.select().from(memberships).where(eq(memberships.mixId, saved.mixId)),
    })

    const before = await snapshot()
    const table = kind === 'membership' ? collections : mixes

    // Disposable test-only fault injection: invalidate the real session between batch statements.
    await db.run(sql`CREATE TRIGGER l1_test_session_loss AFTER UPDATE OF last_operation_id ON ${table}
      WHEN NEW.last_operation_id IS NOT NULL BEGIN
        UPDATE session SET expires_at = 0 WHERE user_id = NEW.user_id;
      END`)

    try {
      const result = await Effect.runPromise(
        withTestLayer(
          Effect.gen(function* () {
            const authority = yield* listeningTestSessionAuthority(owner)

            const write =
              kind === 'membership'
                ? setListeningMembership(
                    owner,
                    created.collectionId,
                    saved.mixId,
                    true,
                    created.version,
                  )
                : deleteListeningItem(owner, saved.mixId, 'mix', saved.version)

            return yield* write.pipe(
              Effect.provideService(CommandAuthority, authority),
              Effect.flip,
            )
          }),
          DatabaseTestLayer,
        ),
      )

      expect(result.reason).toBe('unavailable')
      expect(await snapshot()).toEqual(before)
    } finally {
      await db.run(sql`DROP TRIGGER l1_test_session_loss`)
    }
  }
}, 30_000)
