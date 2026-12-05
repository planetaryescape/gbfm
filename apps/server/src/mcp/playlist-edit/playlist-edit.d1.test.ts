import { AuthSession } from '@gbfm/api/middleware/auth'
import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  musicPlaylistsTable,
  musicPlaylistTracksTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { ConfigService } from '@/services/config.service'
import {
  addTrackToPlaylistEffect,
  removeTrackFromPlaylistEffect,
  reorderPlaylistTracksEffect,
} from '@/services/music-entity/playlist-tracks.service'
import {
  applyPlaylistCommandEffect,
  updatePlaylistEffect,
} from '@/services/music-entity/playlist.service'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'

import { CommandAuthority, makeSessionCommandAuthority } from '../command-authority'
import { createMcpOperationStore, McpOperationStore } from '../operations/store'
import type { LocalPlaylistCommand } from './contracts'

test('persisted session commands share receipt/CAS fencing, original replay and live admin authority', async () => {
  await using fixture = await createEditorialOAuthFixture()
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

  const authority = await Effect.runPromise(
    makeSessionCommandAuthority.pipe(
      Effect.provideService(AuthSession, {
        user: { id: 'owner', email: 'owner@example.com', name: 'Owner' },
        session: { id: 'owner-session', createdAt: new Date() },
      }),
      Effect.provideService(Database, fixture.db),
      Effect.provideService(ConfigService, fixture.config),
    ),
  )

  const store = createMcpOperationStore(fixture.db.$client)

  const run = (command: LocalPlaylistCommand) =>
    Effect.runPromise(
      applyPlaylistCommandEffect(command).pipe(
        Effect.provideService(Database, fixture.db),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpOperationStore, store),
      ),
    )

  const command = {
    operation: 'create_playlist',
    requestId: crypto.randomUUID(),
    metadata: { title: 'Guarded', slug: 'guarded', description: null, coverImageUrl: null },
  } as const

  const created = await run(command)
  expect(created).toMatchObject({ revision: 0, changed: true, replayed: false, membershipCount: 0 })
  expect(await run(command)).toEqual({ ...created, replayed: true })
  expect(await fixture.db.select().from(musicPlaylistsTable)).toHaveLength(1)
  const target = { playlistId: created.playlistId, expectedRevision: 0 }
  await fixture.db.insert(musicTracksTable).values([
    { id: 'track-z', title: 'Z', slug: 'z' },
    { id: 'track-a', title: 'A', slug: 'a' },
    { id: 'track-next', title: 'Next', slug: 'next' },
  ])

  const add = {
    operation: 'add_playlist_tracks',
    ...target,
    requestId: crypto.randomUUID(),
    trackIds: ['track-z', 'track-a'],
  } as const

  const added = await run(add)
  expect(added).toMatchObject({ revision: 1, membershipCount: 2 })

  const contenders = await Promise.all([
    run({
      operation: 'reorder_playlist_tracks',
      ...target,
      expectedRevision: 1,
      requestId: crypto.randomUUID(),
      trackIds: ['track-a', 'track-z'],
    }).then(
      (value) => value.revision,
      (error: Error) => error,
    ),
    run({
      operation: 'add_playlist_tracks',
      ...target,
      expectedRevision: 1,
      requestId: crypto.randomUUID(),
      trackIds: ['track-next'],
    }).then(
      (value) => value.revision,
      (error: Error) => error,
    ),
  ])

  expect(contenders.filter((value) => value === 2)).toHaveLength(1)
  expect(contenders.find((value) => value !== 2)).toHaveProperty('code', 'conflict')

  const memberships = await fixture.db
    .select()
    .from(musicPlaylistTracksTable)
    .where(eq(musicPlaylistTracksTable.playlistId, created.playlistId))
    .orderBy(musicPlaylistTracksTable.position)

  expect(memberships.map((member) => member.trackId)).toEqual(
    memberships.length === 2 ? ['track-a', 'track-z'] : ['track-z', 'track-a', 'track-next'],
  )
  expect(await run(add)).toEqual({ ...added, replayed: true })
  await expect(run({ ...add, trackIds: ['track-next'] })).rejects.toHaveProperty('code', 'conflict')

  const publish = {
    operation: 'publish_playlist',
    ...target,
    expectedRevision: 2,
    requestId: crypto.randomUUID(),
  } as const

  const published = await run(publish)
  expect(published.revision).toBe(3)

  const [row] = await fixture.db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, created.playlistId))

  expect(row?.publishedAt).toBeInstanceOf(Date)
  const noOp = await run({ ...publish, expectedRevision: 3, requestId: crypto.randomUUID() })
  expect(noOp).toMatchObject({ changed: false, revision: 3 })
  expect(await run(publish)).toEqual({ ...published, replayed: true })
  await fixture.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
  await expect(run(publish)).rejects.toHaveProperty('code', 'access_denied')
  expect((await fixture.db.select().from(musicPlaylistsTable))[0]?.revision).toBe(3)
}, 15_000)

test('website writers invalidate MCP revisions and late unfenced changes cannot be overwritten', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const db = fixture.db
  await db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await db.insert(musicTracksTable).values([
    { id: 'a', title: 'A', slug: 'a' },
    { id: 'b', title: 'B', slug: 'b' },
    { id: 'c', title: 'C', slug: 'c' },
  ])

  const authority = await Effect.runPromise(
    makeSessionCommandAuthority.pipe(
      Effect.provideService(AuthSession, {
        user: { id: 'owner', email: 'owner@example.com', name: 'Owner' },
        session: { id: 'owner-session', createdAt: new Date() },
      }),
      Effect.provideService(Database, db),
      Effect.provideService(ConfigService, fixture.config),
    ),
  )

  const store = createMcpOperationStore(db.$client)

  const run = (command: LocalPlaylistCommand, operations: typeof store = store) =>
    Effect.runPromise(
      applyPlaylistCommandEffect(command).pipe(
        Effect.provideService(Database, db),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpOperationStore, operations),
      ),
    )

  const created = await run({
    operation: 'create_playlist',
    requestId: crypto.randomUUID(),
    metadata: { title: 'Original', slug: 'original', description: null, coverImageUrl: null },
  })

  const playlistId = created.playlistId

  const add: LocalPlaylistCommand = {
    operation: 'add_playlist_tracks',
    requestId: crypto.randomUUID(),
    playlistId,
    expectedRevision: 0,
    trackIds: ['a', 'b'],
  }

  const added = await run(add)

  const writers = [
    updatePlaylistEffect(playlistId, { title: 'Browser edit' }),
    addTrackToPlaylistEffect(playlistId, 'c', 2),
    removeTrackFromPlaylistEffect(playlistId, 'c'),
    reorderPlaylistTracksEffect(playlistId, ['b', 'a']),
  ]

  let revision = added.revision

  for (const writer of writers) {
    await Effect.runPromise(writer.pipe(Effect.provideService(Database, db)))
    await expect(
      run({
        operation: 'update_playlist',
        playlistId,
        expectedRevision: revision,
        requestId: crypto.randomUUID(),
        metadata: { title: 'Stale MCP title' },
      }),
    ).rejects.toHaveProperty('code', 'conflict')
    revision += 1
    expect((await db.select().from(musicPlaylistsTable))[0]?.revision).toBe(revision)
    expect((await db.select().from(musicPlaylistsTable))[0]?.title).toBe('Browser edit')
  }

  expect(await run(add)).toEqual({ ...added, replayed: true })

  const interleaved = (change: () => Promise<void>) =>
    McpOperationStore.of({
      ...store,
      execute: (input) => {
        if (input.prepare === undefined) return store.execute(input)
        const prepare = input.prepare

        return store.execute({
          ...input,
          prepare: async () => {
            const plan = await prepare()

            if (plan.status === 'ready') await change()

            return plan
          },
        })
      },
    })

  const lateWriters = [
    async () => {
      await db
        .update(musicPlaylistsTable)
        .set({ description: 'Late legacy edit' })
        .where(eq(musicPlaylistsTable.id, playlistId))
    },
    async () => {
      await db.delete(musicPlaylistTracksTable).where(eq(musicPlaylistTracksTable.trackId, 'b'))
    },
    async () => {
      await db
        .update(musicPlaylistTracksTable)
        .set({ position: 5 })
        .where(eq(musicPlaylistTracksTable.trackId, 'a'))
    },
  ]

  for (const change of lateWriters) {
    await expect(
      run(
        {
          operation: 'update_playlist',
          playlistId,
          expectedRevision: revision,
          requestId: crypto.randomUUID(),
          metadata: { title: 'Must not overwrite late edit' },
        },
        interleaved(change),
      ),
    ).rejects.toHaveProperty('code', 'conflict')
  }

  expect((await db.select().from(musicPlaylistsTable))[0]).toMatchObject({
    title: 'Browser edit',
    description: 'Late legacy edit',
    revision,
  })
  expect(await db.select().from(musicPlaylistTracksTable)).toMatchObject([
    { trackId: 'a', position: 5 },
  ])
}, 15_000)
