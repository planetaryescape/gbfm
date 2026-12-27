import { eq } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { afterEach, expect, test, vi } from 'vitest'

import { user } from '@/db/auth.schema'
import { emailDeliveryLogsTable, userEmailPreferencesTable } from '@/db/email.schema'
import { DatabaseLayer } from '@/db/layer'
import { musicReminder } from '@/db/music-reminder.schema'
import { oauthClient, oauthResource } from '@/db/oauth.schema'
import { listeningClientReference } from '@/lib/listening-room-client'
import { ListeningReminderPage, ReminderCommandResult } from '@/mcp/reminders/contracts'
import { ConfigService } from '@/services/config.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { makeRecordingEmailTransport } from '@/services/email-transport.service'
import { processReminderJob } from '@/services/reminder-processor'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'
import { createTestWebHandler } from '@/test/http-handler'
import { reminderClock } from '@/test/reminder-clock'

const commandNames = [
  'create_music_reminder',
  'update_music_reminder',
  'reschedule_music_reminder',
  'cancel_music_reminder',
]

const fixture = async (listening = false) => {
  const f = await createEditorialOAuthFixture()
  const scopes = 'reminders:read reminders:write offline_access'
  const client = await f.register(scopes)
  await f.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const tokens = async (actor: string, scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (await f.exchange(client, await f.authorize(client, actor, scope))).json(),
    )

  const writer = await tokens('reader', scopes)
  const reader = await tokens('reader', 'reminders:read offline_access')
  const other = await tokens('other', scopes)
  const writeOnly = await tokens('owner', 'reminders:write offline_access')

  if (listening) {
    vi.stubEnv('LISTENING_ROOM_CLIENT_ID', client)
    await f.db
      .update(oauthClient)
      .set({ referenceId: listeningClientReference })
      .where(eq(oauthClient.clientId, client))
  }

  const config = Layer.succeed(ConfigService, {
    ...f.config,
    auth: {
      ...f.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  })

  const makeApp = () => createTestWebHandler(f.database, undefined, undefined, undefined, config)
  let app = makeApp()

  const dispatch = async (id: string, at: string) => {
    const clock = reminderClock(Date.parse(at) + 1)
    const transport = makeRecordingEmailTransport()
    const database = DatabaseLayer(f.database)

    await Effect.runPromise(
      withTestLayer(
        processReminderJob(id),
        Layer.mergeAll(
          database,
          clock.layer,
          EmailDeliveryLive.pipe(
            Layer.provide(Layer.mergeAll(database, clock.layer, config, transport.layer)),
          ),
        ),
      ),
    )

    return transport.messages
  }

  const rpc = async (
    method: string,
    name = '',
    args: Schema.Json = {},
    token = writer.access_token,
  ) => {
    const response = await app.handler(
      new Request(f.config.mcp.resourceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': method,
          'mcp-name': name,
          authorization: `Bearer ${Redacted.value(token)}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params: {
            name,
            arguments: args,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )

    const text = await response.text()

    return {
      status: response.status,
      body:
        text.length === 0
          ? null
          : Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text),
    }
  }

  return {
    ...f,
    client,
    dispatch,
    writer,
    reader,
    other,
    writeOnly,
    rpc,
    call: (name: string, args: Schema.Json, token = writer.access_token) =>
      rpc('tools/call', name, args, token),
    restart: async () => {
      await app.dispose()
      app = makeApp()
    },
    [Symbol.asyncDispose]: async () => {
      await app.dispose()
      await f[Symbol.asyncDispose]()
    },
  }
}

const input = () => ({
  requestId: crypto.randomUUID(),
  musicTitle: 'Nothing Is Still',
  artistName: 'Leon Vynehall',
  musicUrl: 'https://open.spotify.com/album/6WeIO0CpDMiMXTglv0KuLr',
  reminderDate: '2030-01-01T10:00:00.000Z',
  notes: "I've liked one song at a time randomly over the years.",
})

const result = (body: Schema.Json | undefined) =>
  Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: ReminderCommandResult }) }),
  )(body).result.structuredContent

const denied = (code: string) => ({
  result: { isError: true, content: [{ text: expect.stringContaining(code) }] },
})

afterEach(() => vi.unstubAllEnvs())

test('production MCP discovery and writes require independent reminder consent, including for listeners', async () => {
  await using h = await fixture()

  const listing = Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.Struct({
        tools: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            annotations: Schema.Struct({
              readOnlyHint: Schema.Boolean,
              idempotentHint: Schema.Boolean,
              openWorldHint: Schema.Boolean,
            }),
          }),
        ),
      }),
    }),
  )

  const writer = listing((await h.rpc('tools/list')).body).result.tools
  expect(writer.map((tool) => tool.name)).toEqual(expect.arrayContaining(commandNames))

  for (const tool of writer.filter((tool) => commandNames.includes(tool.name)))
    expect(tool.annotations).toMatchObject({
      readOnlyHint: false,
      idempotentHint: true,
      openWorldHint: true,
    })

  const reader = listing(
    (await h.rpc('tools/list', '', {}, h.reader.access_token)).body,
  ).result.tools.map((tool) => tool.name)

  expect(reader).toContain('list_music_reminders')
  expect(reader).toContain('list_listening_reminders')

  for (const name of commandNames) {
    expect(reader).not.toContain(name)
    expect((await h.call(name, input(), h.reader.access_token)).body).toMatchObject(
      denied('access_denied'),
    )
  }

  const writeOnly = listing(
    (await h.rpc('tools/list', '', {}, h.writeOnly.access_token)).body,
  ).result.tools.map((tool) => tool.name)

  expect(writeOnly).toEqual(expect.arrayContaining(commandNames))
  expect(writeOnly).not.toContain('list_music_reminders')
  expect(writeOnly).not.toContain('list_listening_reminders')
  expect(
    result((await h.call('create_music_reminder', input(), h.writeOnly.access_token)).body),
  ).toMatchObject({ commandRevision: 1, dispatchState: 'open' })
}, 15_000)

test('MCP create survives restart and concurrent retries; reschedule and cancellation preserve original receipts', async () => {
  await using h = await fixture()
  const create = input()

  const responses = await Promise.all([
    h.call('create_music_reminder', create),
    h.call('create_music_reminder', create),
  ])

  const original = result(responses[0]?.body)
  expect(result(responses[1]?.body)).toEqual(original)
  expect(await h.db.select().from(musicReminder)).toHaveLength(1)
  await h.restart()
  expect(result((await h.call('create_music_reminder', create)).body)).toEqual(original)
  expect(
    (await h.call('create_music_reminder', { ...create, notes: 'Changed' })).body,
  ).toMatchObject(denied('conflict'))

  const move = {
    requestId: crypto.randomUUID(),
    reminderId: original.reminderId,
    expectedRevision: original.commandRevision,
    reminderDate: '2030-02-01T10:00:00.000Z',
  }

  const moved = result((await h.call('reschedule_music_reminder', move)).body)
  expect(moved).toMatchObject({ commandRevision: 2, reminderDate: move.reminderDate })
  expect(
    (await h.call('reschedule_music_reminder', { ...move, requestId: crypto.randomUUID() })).body,
  ).toMatchObject(denied('conflict'))

  const cancel = {
    requestId: crypto.randomUUID(),
    reminderId: original.reminderId,
    expectedRevision: moved.commandRevision,
  }

  const cancelled = result((await h.call('cancel_music_reminder', cancel)).body)
  expect(cancelled).toMatchObject({ commandRevision: 3, dispatchState: 'cancelled' })
  await h.restart()
  expect(result((await h.call('cancel_music_reminder', cancel)).body)).toEqual(cancelled)
  expect(result((await h.call('create_music_reminder', create)).body)).toEqual(original)
  expect(result((await h.call('reschedule_music_reminder', move)).body)).toEqual(moved)
  const rows = await h.db.select().from(musicReminder)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ userId: 'reader', dispatchState: 'cancelled', isSent: false })
}, 15_000)

test('MCP commands reject invalid dates and missing revisions, hide foreign reminders and refuse recall after dispatch', async () => {
  await using h = await fixture()

  for (const reminderDate of ['2030-02-30T10:00:00Z', '2030-01-01T10:00:00', 'tomorrow']) {
    const response = await h.call('create_music_reminder', { ...input(), reminderDate })
    expect(response.body).toMatchObject({ result: { isError: true } })
  }

  for (const fields of [
    { userId: 'other' },
    { recipient: 'other@example.com' },
    { email: 'other@example.com' },
  ]) {
    expect((await h.call('create_music_reminder', { ...input(), ...fields })).body).toMatchObject({
      result: { isError: true },
    })
  }

  expect(await h.db.select().from(musicReminder)).toHaveLength(0)
  const original = result((await h.call('create_music_reminder', input())).body)

  const cancel = {
    requestId: crypto.randomUUID(),
    reminderId: original.reminderId,
    expectedRevision: original.commandRevision,
  }

  expect(
    (
      await h.call('cancel_music_reminder', {
        requestId: crypto.randomUUID(),
        reminderId: original.reminderId,
      })
    ).body,
  ).toMatchObject({ result: { isError: true } })
  expect((await h.call('cancel_music_reminder', cancel, h.other.access_token)).body).toMatchObject(
    denied('not_found'),
  )
  await h.db
    .update(musicReminder)
    .set({ dispatchState: 'fenced' })
    .where(eq(musicReminder.id, original.reminderId))
  expect((await h.call('cancel_music_reminder', cancel)).body).toMatchObject(
    denied('delivery_may_have_started'),
  )
  expect(
    (
      await h.call('reschedule_music_reminder', {
        ...cancel,
        requestId: crypto.randomUUID(),
        reminderDate: '2030-02-01T10:00:00Z',
      })
    ).body,
  ).toMatchObject(denied('delivery_may_have_started'))
}, 15_000)

test('removing reminder write policy blocks fresh calls and receipt replay without expanding existing grants', async () => {
  await using h = await fixture()
  const create = input()
  result((await h.call('create_music_reminder', create)).body)
  await h.db.update(oauthResource).set({
    allowedScopes: JSON.stringify(['reminders:read', 'offline_access']),
    policyVersion: 2,
  })

  for (const args of [create, input()]) {
    const response = await h.call('create_music_reminder', args)
    expect(response.status).toBe(401)
    expect(JSON.stringify(response.body)).not.toContain('reminderId')
  }

  expect(await h.db.select().from(musicReminder)).toHaveLength(1)
}, 15_000)

test('listening reminders expose the exact private page with tied-date keysets bound to view and OAuth grant', async () => {
  await using h = await fixture(true)

  const decode = Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: ListeningReminderPage }) }),
    { onExcessProperty: 'error' },
  )

  const page = (body: Schema.Json) => {
    const envelope = Schema.decodeUnknownSync(
      Schema.Struct({ result: Schema.Struct({ structuredContent: Schema.Json }) }),
    )(body)

    return decode(envelope).result.structuredContent
  }

  const list = (args: Schema.Json, token = h.writer.access_token) =>
    h.call('list_listening_reminders', args, token).then(({ body }) => page(body))

  expect(await list({ view: 'upcoming' })).toEqual({
    deliveryEligibility: 'allowed',
    reminders: [],
    nextCursor: null,
  })
  const artwork = 'https://art.example.test/cover.png'
  const payload = { ...input(), albumCoverUrl: artwork }
  const firstCreated = result((await h.call('create_music_reminder', payload)).body)
  const secondCreated = result((await h.call('create_music_reminder', input())).body)

  const [first, second] = [firstCreated, secondCreated].sort((a, b) =>
    a.reminderId.localeCompare(b.reminderId),
  )

  if (!first || !second) throw new Error('Expected two receipts')
  await h.call('create_music_reminder', input(), h.other.access_token)
  await h.db
    .update(musicReminder)
    .set({ status: 'failed' })
    .where(eq(musicReminder.id, first.reminderId))
  const slice = await list({ view: 'upcoming', limit: 1 })
  expect(slice.reminders).toEqual([
    {
      id: first.reminderId,
      title: payload.musicTitle,
      artistName: payload.artistName,
      musicUrl: payload.musicUrl,
      artworkUrl: first.reminderId === firstCreated.reminderId ? artwork : null,
      reminderDate: payload.reminderDate,
      commandRevision: 1,
      delivery: { state: 'failed' },
      canReschedule: true,
      canCancel: true,
    },
  ])

  if (!slice.nextCursor) throw new Error('Expected another page')
  const secondClient = await h.register('reminders:read offline_access')

  const secondConnection = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await h.exchange(
        secondClient,
        await h.authorize(secondClient, 'reader', 'reminders:read offline_access'),
      )
    ).json(),
  )

  expect(await list({ view: 'upcoming', limit: 1, cursor: slice.nextCursor })).toMatchObject({
    reminders: [{ id: second.reminderId }],
    nextCursor: null,
  })
  expect((await list({ view: 'upcoming' }, h.reader.access_token)).reminders).toMatchObject([
    { canCancel: false, canReschedule: false },
    { canCancel: false, canReschedule: false },
  ])

  for (const [args, token] of [
    [{ view: 'upcoming', cursor: slice.nextCursor }, h.other.access_token],
    [{ view: 'upcoming', cursor: slice.nextCursor }, secondConnection.access_token],
    [{ view: 'sent', cursor: slice.nextCursor }, h.writer.access_token],
    [{ view: 'upcoming', cursor: `${slice.nextCursor}tampered` }, h.writer.access_token],
  ] as const) {
    expect((await h.call('list_listening_reminders', args, token)).body).toMatchObject(
      denied('invalid_input'),
    )
  }

  expect(
    (await h.call('list_listening_reminders', { view: 'upcoming', userId: 'other' })).body,
  ).toMatchObject({ result: { isError: true } })
  expect(
    (await h.call('list_listening_reminders', { view: 'upcoming' }, h.writeOnly.access_token)).body,
  ).toMatchObject(denied('access_denied'))

  await h.db
    .update(musicReminder)
    .set({ isSent: true, status: 'sent', dispatchState: 'accepted' })
    .where(eq(musicReminder.id, first.reminderId))
  result(
    (
      await h.call('cancel_music_reminder', {
        requestId: crypto.randomUUID(),
        reminderId: second.reminderId,
        expectedRevision: 1,
      })
    ).body,
  )
  expect((await list({ view: 'sent' })).reminders).toMatchObject([
    { id: first.reminderId, delivery: { state: 'sent' }, canCancel: false, canReschedule: false },
  ])
  expect((await list({ view: 'cancelled' })).reminders).toMatchObject([
    {
      id: second.reminderId,
      delivery: { state: 'cancelled' },
      canCancel: false,
      canReschedule: false,
    },
  ])
  expect((await list({ view: 'upcoming' })).reminders).toEqual([])
  vi.unstubAllEnvs()
  expect((await h.call('list_listening_reminders', { view: 'upcoming' })).status).toBe(401)
  await h.db
    .update(oauthClient)
    .set({ referenceId: null })
    .where(eq(oauthClient.clientId, h.client))

  const refreshed = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await h.request('/oauth2/token', {
        grant_type: 'refresh_token',
        client_id: h.client,
        refresh_token: Redacted.value(h.writer.refresh_token),
        resource: h.config.mcp.resourceUrl,
      })
    ).json(),
  )

  expect(
    await list({ view: 'upcoming', cursor: slice.nextCursor }, refreshed.access_token),
  ).toEqual({ deliveryEligibility: 'allowed', reminders: [], nextCursor: null })
}, 15_000)

test('revoking a listening-room connection blocks reads and receipt replay while accepted reminders still dispatch', async () => {
  await using h = await fixture(true)
  const create = input()
  const saved = result((await h.call('create_music_reminder', create)).body)

  const revoked = await h.request('/oauth2/revoke', {
    client_id: h.client,
    token: Redacted.value(h.writer.refresh_token),
    token_type_hint: 'refresh_token',
  })

  expect(revoked.status).toBe(200)
  expect((await h.call('list_listening_reminders', { view: 'upcoming' })).status).toBe(401)
  expect((await h.call('create_music_reminder', create)).status).toBe(401)

  expect(await h.dispatch(saved.reminderId, create.reminderDate)).toMatchObject([
    { to: 'reader@example.com' },
  ])
  expect(await h.db.select().from(emailDeliveryLogsTable)).toMatchObject([
    { emailType: 'MUSIC_REMINDER', status: 'SENT' },
  ])
  expect(await h.db.select().from(musicReminder)).toMatchObject([
    { status: 'sent', commandRevision: 1 },
  ])
}, 15_000)

test('listening commands refuse fresh ineligible schedules but preserve receipts and allow cancellation', async () => {
  await using h = await fixture(true)
  const create = input()
  await h.db.update(user).set({ emailVerified: false }).where(eq(user.id, 'reader'))
  expect((await h.call('create_music_reminder', create)).body).toMatchObject(denied('verify_email'))
  expect(await h.db.select().from(musicReminder)).toEqual([])
  expect((await h.call('list_listening_reminders', { view: 'upcoming' })).body).toMatchObject({
    result: {
      structuredContent: { deliveryEligibility: 'verify_email', reminders: [], nextCursor: null },
    },
  })
  await h.db.update(user).set({ emailVerified: true }).where(eq(user.id, 'reader'))
  await h.db.insert(userEmailPreferencesTable).values({
    userId: 'reader',
    mixReleaseEnabled: false,
    promotionalEnabled: false,
    globalUnsubscribe: true,
  })
  expect((await h.call('create_music_reminder', create)).body).toMatchObject(
    denied('notifications_disabled'),
  )
  await h.db.update(userEmailPreferencesTable).set({ globalUnsubscribe: false })
  expect(
    (await h.call('create_music_reminder', { ...create, reminderDate: '1970-01-01T00:00:00Z' }))
      .body,
  ).toMatchObject(denied('invalid_time'))

  const [one, two] = await Promise.all([
    h.call('create_music_reminder', create),
    h.call('create_music_reminder', create),
  ])

  const original = result(one.body)
  expect(result(two.body)).toEqual(original)
  expect(await h.db.select().from(musicReminder)).toMatchObject([{ sourceClientId: h.client }])
  await h.db
    .update(user)
    .set({ email: 'changed@example.test', emailVerified: false })
    .where(eq(user.id, 'reader'))
  expect(result((await h.call('create_music_reminder', create)).body)).toEqual(original)
  expect(
    (await h.call('create_music_reminder', { ...create, notes: 'different' })).body,
  ).toMatchObject(denied('conflict'))
  expect(await h.dispatch(original.reminderId, create.reminderDate)).toEqual([])
  expect((await h.call('list_listening_reminders', { view: 'upcoming' })).body).toMatchObject({
    result: {
      structuredContent: {
        deliveryEligibility: 'verify_email',
        reminders: [
          {
            id: original.reminderId,
            delivery: { state: 'paused', reason: 'verify_email' },
            commandRevision: original.commandRevision,
            canCancel: true,
            canReschedule: false,
          },
        ],
      },
    },
  })

  const controls = {
    requestId: crypto.randomUUID(),
    reminderId: original.reminderId,
    expectedRevision: original.commandRevision,
  }

  expect(
    (await h.call('reschedule_music_reminder', { ...controls, reminderDate: create.reminderDate }))
      .body,
  ).toMatchObject(denied('verify_email'))
  expect(result((await h.call('cancel_music_reminder', controls)).body)).toMatchObject({
    dispatchState: 'cancelled',
    commandRevision: 2,
  })
}, 15_000)
