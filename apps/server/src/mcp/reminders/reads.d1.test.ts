import { McpPrincipal } from '@gbfm/core/editorial-mcp'
import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { Effect, Layer, Logger, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { describe, expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import * as schema from '@/db/exports'
import { Database, DatabaseLayer } from '@/db/layer'
import { musicReminder } from '@/db/music-reminder.schema'
import { McpActor } from '@/mcp/authorization'
import { makeMcpLayer } from '@/mcp/server'
import { MusicReminderService, MusicReminderServiceLayer } from '@/services/music-reminder.service'
import { withTestLayer } from '@/test/effect'
import { createMigratedD1Database } from '@/test/migrate-d1'

import { type ListListeningRemindersInput, ListMusicRemindersResult } from './contracts'
import { ReminderReadService, ReminderReadServiceLayer } from './reads'
import { ReminderToolkit, ReminderToolHandlersLayer } from './toolkit'

const principal = (userId = 'listener', scopes = ['reminders:read']) =>
  Schema.decodeUnknownSync(McpPrincipal)({ userId, scopes, clientId: 'reminder-test' })

const fixture = async () => {
  const resource = await createMigratedD1Database()
  const database = DatabaseLayer(resource.database)
  const db = Effect.runSync(withTestLayer(Database, database))
  await db.insert(user).values([
    { id: 'listener', name: 'Listener', email: 'listener@example.test', role: 'user' },
    { id: 'admin', name: 'Admin', email: 'admin@example.test', role: 'admin' },
    { id: 'empty', name: 'Empty', email: 'empty@example.test', role: 'user' },
  ])

  // Reverse insertion order and interleave a foreign row before the first own row.
  const rows = [
    ...Array.from({ length: 52 }, (_, index) => ({
      id: `own-${String(51 - index).padStart(2, '0')}`,
      userId: 'listener',
      musicTitle: `Title ${51 - index}`,
      artistName: 'Artist',
      musicUrl: 'https://private.example.test/music',
      notes: 'private notes',
      reminderDate: new Date(0),
    })),
    {
      id: 'foreign',
      userId: 'admin',
      musicTitle: 'Foreign',
      artistName: 'Other',
      musicUrl: 'https://example.test',
      reminderDate: new Date(-1),
    },
  ]

  // D1 caps bound parameters per statement, so seed one row per statement.
  for (const row of rows) await db.insert(musicReminder).values(row)
  const service = MusicReminderServiceLayer.pipe(Layer.provide(database))
  const reads = ReminderReadServiceLayer.pipe(Layer.provide(service), Layer.provide(database))

  const run = <A, E>(effect: Effect.Effect<A, E, ReminderReadService>, actor = principal()) =>
    Effect.runPromise(withTestLayer(effect, reads).pipe(Effect.provideService(McpActor, actor)))

  const list = (input: { limit?: number; offset?: number } = {}) =>
    Effect.flatMap(ReminderReadService, (service) => service.list(input))

  return { ...resource, db, database, service, reads, run, list }
}

describe('owner-only reminder reads on migrated D1', () => {
  test('listening pages use three queries and seek into owner-and-view indexes rather than scanning old history', async () => {
    await using f = await fixture()
    await f.db.$client
      .prepare(`
      WITH RECURSIVE history(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM history WHERE n<2000)
      INSERT INTO music_reminder
        (id,user_id,music_title,artist_name,music_url,reminder_date,status,is_sent,dispatch_state,created_at,updated_at)
      SELECT 'historic-' || n, 'listener', 'Old mix', 'Artist', 'https://example.test/mix',
        -n, CASE WHEN n%4=0 THEN 'pending' ELSE 'sent' END,
        CASE WHEN n%4=0 THEN 0 ELSE 1 END, CASE WHEN n%4=0 THEN 'cancelled' ELSE 'accepted' END, 0, 0
      FROM history
    `)
      .run()
    const statements: Array<{ readonly query: string; readonly params: Array<unknown> }> = []

    const logged = drizzle(f.db.$client, {
      schema,
      logger: { logQuery: (query, params) => statements.push({ query, params }) },
    })

    const database = Layer.succeed(Database, logged)
    const reads = ReminderReadServiceLayer.pipe(Layer.provide(f.service), Layer.provide(database))

    const actor = Schema.decodeUnknownSync(McpPrincipal)({
      ...principal(),
      grantId: crypto.randomUUID(),
    })

    const read = async (input: typeof ListListeningRemindersInput.Type, expectedLength: number) => {
      statements.length = 0

      const page = await Effect.runPromise(
        withTestLayer(
          Effect.flatMap(ReminderReadService, (service) => service.listListening(input)),
          reads,
        ).pipe(Effect.provideService(McpActor, actor)),
      )

      expect(page.reminders).toHaveLength(expectedLength)
      expect(statements).toHaveLength(3)
      const query = statements.find(({ query }) => query.includes('from "music_reminder"'))

      if (!query) throw new Error('Expected the owner page query')

      const plan = await f.db.$client
        .prepare(`EXPLAIN QUERY PLAN ${query.query}`)
        .bind(...query.params)
        .all<{ detail: string }>()

      const seek = input.cursor === undefined ? ')' : ' AND (reminder_date,id)>(?,?))'
      expect(plan.results.map(({ detail }) => detail)).toEqual([
        `SEARCH music_reminder USING INDEX music_reminder_${input.view}_page_idx (user_id=?${seek}`,
      ])

      return page
    }

    for (const view of ['upcoming', 'sent', 'cancelled'] as const) {
      const first = await read({ view, limit: 50 }, 50)

      if (!first.nextCursor) throw new Error('Expected a second page')

      const next = await read(
        { view, limit: 50, cursor: first.nextCursor },
        view === 'upcoming' ? 2 : 50,
      )

      expect(new Set([...first.reminders, ...next.reminders].map(({ id }) => id)).size).toBe(
        first.reminders.length + next.reminders.length,
      )
    }
  })

  test('defaults, ties, offset, sentinel, maximum and empty pages exclude other owners', async () => {
    await using f = await fixture()
    const first = await f.run(f.list())
    expect(first.pagination).toEqual({ limit: 20, offset: 0, hasMore: true })
    expect(first.reminders.map((row) => row.id)).toEqual(
      Array.from({ length: 20 }, (_, index) => `own-${String(index).padStart(2, '0')}`),
    )
    expect(first.reminders[0]).toEqual({
      id: 'own-00',
      musicTitle: 'Title 0',
      artistName: 'Artist',
      reminderDate: '1970-01-01T00:00:00.000Z',
      status: 'pending',
      isSent: false,
      commandRevision: 1,
      dispatchState: 'open',
    })
    const last = await f.run(f.list({ limit: 2, offset: 50 }))
    expect(last.reminders.map((row) => row.id)).toEqual(['own-50', 'own-51'])
    expect(last.pagination.hasMore).toBe(false)
    expect((await f.run(f.list({ limit: 50 }))).reminders).toHaveLength(50)
    expect(await f.run(f.list({ offset: 52 }))).toEqual({
      reminders: [],
      pagination: { limit: 20, offset: 52, hasMore: false },
    })
    expect((await f.run(f.list(), principal('empty'))).reminders).toEqual([])
    expect((await f.run(f.list(), principal('admin'))).reminders.map((row) => row.id)).toEqual([
      'foreign',
    ])
  })

  test('write scope is not read authority; missing/deleted/banned accounts fail live', async () => {
    await using f = await fixture()

    for (const actor of [
      principal('listener', ['reminders:write']),
      principal('listener', ['catalogue:read']),
      principal('missing'),
    ])
      expect(await f.run(Effect.flip(f.list()), actor)).toMatchObject({ code: 'access_denied' })
    expect(await Effect.runPromise(withTestLayer(Effect.flip(f.list()), f.reads))).toMatchObject({
      code: 'access_denied',
    })
    await f.db.update(user).set({ banned: true }).where(eq(user.id, 'listener'))
    expect(await f.run(Effect.flip(f.list()))).toMatchObject({ code: 'access_denied' })
    await f.db.delete(user).where(eq(user.id, 'listener'))
    expect(await f.run(Effect.flip(f.list()))).toMatchObject({ code: 'access_denied' })
  })

  test('pagination is validated at both MCP service and application service boundaries', async () => {
    await using f = await fixture()

    for (const input of [
      { limit: -1 },
      { limit: 0 },
      { limit: 51 },
      { limit: 1.5 },
      { offset: -1 },
      { offset: 10_001 },
      { offset: NaN },
    ]) {
      expect(await f.run(Effect.flip(f.list(input)))).toMatchObject({ code: 'invalid_input' })

      const result = await Effect.runPromise(
        withTestLayer(
          Effect.flatMap(MusicReminderService, (service) =>
            Effect.flip(service.getPageByUserId('listener', { limit: 20, offset: 0, ...input })),
          ),
          f.service,
        ),
      )

      expect(result._tag).toBe('DatabaseError')
    }
  })

  test('UTF-8 result-payload budget rejects an oversized persisted summary without leaking it', async () => {
    await using f = await fixture()
    await f.db
      .update(musicReminder)
      .set({ musicTitle: '🎵'.repeat(70_000) })
      .where(eq(musicReminder.id, 'own-00'))
    const error = await f.run(Effect.flip(f.list({ limit: 1 })))
    expect(error).toMatchObject({ code: 'unavailable' })
    expect(JSON.stringify(error)).not.toContain('🎵')
    expect((await f.run(f.list({ limit: 1, offset: 1 }))).reminders[0]?.id).toBe('own-01')
  })

  test('invalid persisted dates return a typed unavailable error instead of a defect', async () => {
    await using f = await fixture()
    await f.db.$client
      .prepare('UPDATE music_reminder SET reminder_date = 9000000000000000 WHERE id = ?')
      .bind('own-00')
      .run()
    const logs: Array<unknown> = []
    const logging = Logger.layer([Logger.make(({ message }) => logs.push(message))])

    const result = await Effect.runPromise(
      withTestLayer(
        Effect.flip(f.list({ offset: 51, limit: 1 })),
        Layer.merge(f.reads, logging),
      ).pipe(Effect.provideService(McpActor, principal())),
    )

    expect(result).toMatchObject({
      code: 'unavailable',
    })
    expect(JSON.stringify(logs)).toContain('invalid_persisted_row')
    expect(JSON.stringify(logs)).not.toContain('listener')
    expect(JSON.stringify(logs)).not.toContain('9000000000000000')
  })

  test('D1 failures emit a safe diagnostic without query parameters or raw causes', async () => {
    await using f = await fixture()
    await f.db.$client.prepare('DROP TABLE music_reminder').run()
    const logs: Array<unknown> = []
    const logging = Logger.layer([Logger.make(({ message }) => logs.push(message))])

    const result = await Effect.runPromise(
      withTestLayer(Effect.flip(f.list()), Layer.merge(f.reads, logging)).pipe(
        Effect.provideService(McpActor, principal()),
      ),
    )

    expect(result).toMatchObject({ code: 'unavailable' })
    const serialized = JSON.stringify(logs)

    for (const field of [
      'mcp.reminders.unavailable',
      'reminders.page',
      'music_reminder',
      'database_error',
    ])
      expect(serialized).toContain(field)

    for (const secret of ['listener', 'userId', 'SELECT', 'no such table', 'private notes'])
      expect(serialized).not.toContain(secret)
    expect(JSON.stringify(result)).not.toContain('no such table')
  })

  test('real MCP HTTP call projects an owner-only D1 summary page', async () => {
    await using f = await fixture()

    const app = HttpRouter.toWebHandler(
      makeMcpLayer([], ReminderToolkit).pipe(
        Layer.provide(ReminderToolHandlersLayer),
        Layer.provide(f.reads),
        Layer.provide(HttpServer.layerServices),
      ),
      {
        disableLogger: true,
        middleware: (effect) => effect.pipe(Effect.provideService(McpActor, principal())),
      },
    )

    try {
      const response = await app.handler(
        new Request('https://example.test/mcp', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': 'tools/call',
            'mcp-name': 'list_music_reminders',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: {
              name: 'list_music_reminders',
              arguments: { limit: 2, offset: 50 },
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            },
          }),
        }),
      )

      expect(response.status).toBe(200)
      const text = await response.text()

      const payload =
        text.startsWith('event:') || text.startsWith('data:')
          ? text
              .split('\n')
              .find((line) => line.startsWith('data:'))
              ?.slice(5)
          : text

      if (!payload) throw new Error('Missing MCP response')

      const result = Schema.decodeUnknownSync(
        Schema.Struct({
          result: Schema.Struct({
            structuredContent: ListMusicRemindersResult,
            isError: Schema.optional(Schema.Boolean),
          }),
        }),
      )(JSON.parse(payload))

      expect(result.result.isError).not.toBe(true)
      expect(result.result.structuredContent.reminders.map((row) => row.id)).toEqual([
        'own-50',
        'own-51',
      ])
    } finally {
      await app.dispose()
    }
  })
})
