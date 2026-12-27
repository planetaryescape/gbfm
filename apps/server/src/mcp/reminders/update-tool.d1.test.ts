import { eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { emailDeliveryLogsTable } from '@/db/email.schema'
import { musicReminder } from '@/db/music-reminder.schema'
import { oauthResource } from '@/db/oauth.schema'
import { ReminderCommandResult } from '@/mcp/reminders/contracts'
import { ConfigService } from '@/services/config.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

const scopes = 'reminders:read reminders:write offline_access'

const input = () => ({
  requestId: crypto.randomUUID(),
  musicTitle: 'Original title',
  artistName: 'Artist',
  musicUrl: 'https://private.example.test/mix',
  albumCoverUrl: 'https://private.example.test/cover',
  reminderDate: '2030-01-01T10:00:00.000Z',
  notes: 'Private notes',
})

const result = (body: Schema.Json | undefined) =>
  Schema.decodeUnknownSync(
    Schema.Struct({ result: Schema.Struct({ structuredContent: ReminderCommandResult }) }),
  )(body).result.structuredContent

const denied = (code: string) => ({
  result: { isError: true, content: [{ text: expect.stringContaining(code) }] },
})

test('MCP reminder metadata edits use owner revisions, preserve omission and replay original receipts', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const client = await fixture.register(scopes)
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const tokens = async (actor: string, scope: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (await fixture.exchange(client, await fixture.authorize(client, actor, scope))).json(),
    )

  const writer = await tokens('owner', scopes)
  const other = await tokens('other', 'reminders:write offline_access')
  const readOnly = await tokens('owner', 'reminders:read offline_access')
  const writeOnly = await tokens('owner', 'reminders:write offline_access')

  const config = Layer.succeed(ConfigService, {
    ...fixture.config,
    auth: {
      ...fixture.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  })

  const app = createTestWebHandler(fixture.database, undefined, undefined, undefined, config)

  const rpc = async (
    method: string,
    name = '',
    args: Schema.Json = {},
    token = writer.access_token,
  ) => {
    const response = await app.handler(
      new Request(fixture.config.mcp.resourceUrl, {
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

  const call = (name: string, args: Schema.Json, token = writer.access_token) =>
    rpc('tools/call', name, args, token)

  try {
    const listing = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          tools: Schema.Array(
            Schema.Struct({
              name: Schema.String,
              annotations: Schema.Struct({
                readOnlyHint: Schema.Boolean,
                destructiveHint: Schema.Boolean,
                idempotentHint: Schema.Boolean,
                openWorldHint: Schema.Boolean,
              }),
              outputSchema: Schema.Json,
            }),
          ),
        }),
      }),
    )

    const tools = listing((await rpc('tools/list')).body).result.tools
    const update = tools.find((tool) => tool.name === 'update_music_reminder')

    expect(update?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    })
    expect(JSON.stringify(update?.outputSchema)).not.toMatch(/musicTitle|notes|musicUrl|userId/)
    expect(
      listing((await rpc('tools/list', '', {}, readOnly.access_token)).body).result.tools.map(
        (tool) => tool.name,
      ),
    ).not.toContain('update_music_reminder')
    expect(
      listing((await rpc('tools/list', '', {}, writeOnly.access_token)).body).result.tools.map(
        (tool) => tool.name,
      ),
    ).toContain('update_music_reminder')

    const created = result(
      (await call('create_music_reminder', input(), writeOnly.access_token)).body,
    )

    const edit = {
      requestId: crypto.randomUUID(),
      reminderId: created.reminderId,
      expectedRevision: created.commandRevision,
      musicTitle: 'Edited title',
      notes: null,
    }

    expect((await call('update_music_reminder', edit, readOnly.access_token)).body).toMatchObject(
      denied('access_denied'),
    )
    const edited = result((await call('update_music_reminder', edit)).body)
    expect(edited).toEqual({
      reminderId: created.reminderId,
      commandRevision: 2,
      dispatchState: 'open',
      reminderDate: '2030-01-01T10:00:00.000Z',
    })
    expect(await fixture.db.select().from(musicReminder)).toMatchObject([
      {
        musicTitle: 'Edited title',
        artistName: 'Artist',
        musicUrl: 'https://private.example.test/mix',
        albumCoverUrl: 'https://private.example.test/cover',
        notes: null,
        commandRevision: 2,
      },
    ])
    expect(JSON.stringify(edited)).not.toMatch(/Edited title|private\.example/)

    const clear = {
      requestId: crypto.randomUUID(),
      reminderId: created.reminderId,
      expectedRevision: 2,
      albumCoverUrl: null,
      reminderDate: '2030-02-01T10:00:00.125Z',
    }

    expect(result((await call('update_music_reminder', clear)).body)).toMatchObject({
      commandRevision: 3,
      dispatchState: 'open',
      reminderDate: clear.reminderDate,
    })
    expect(result((await call('update_music_reminder', edit)).body)).toEqual(edited)
    expect(
      (await call('update_music_reminder', { ...edit, musicTitle: 'Changed retry' })).body,
    ).toMatchObject(denied('conflict'))
    expect(
      (
        await call('update_music_reminder', {
          requestId: crypto.randomUUID(),
          reminderId: created.reminderId,
          expectedRevision: 1,
          notes: 'Stale',
        })
      ).body,
    ).toMatchObject(denied('conflict'))
    expect(
      (
        await call('update_music_reminder', {
          requestId: crypto.randomUUID(),
          reminderId: created.reminderId,
          musicTitle: 'Missing revision',
        })
      ).body,
    ).toMatchObject({ result: { isError: true } })
    expect(
      (
        await call(
          'update_music_reminder',
          {
            requestId: crypto.randomUUID(),
            reminderId: created.reminderId,
            expectedRevision: 3,
            notes: 'Foreign',
          },
          other.access_token,
        )
      ).body,
    ).toMatchObject(denied('not_found'))
    expect(
      (
        await call('update_music_reminder', {
          requestId: crypto.randomUUID(),
          reminderId: created.reminderId,
          expectedRevision: 3,
          notes: 'Extra field',
          userId: 'other',
        })
      ).body,
    ).toMatchObject({ result: { isError: true } })

    await fixture.db
      .update(musicReminder)
      .set({ dispatchState: 'fenced' })
      .where(eq(musicReminder.id, created.reminderId))
    expect(
      (
        await call('update_music_reminder', {
          requestId: crypto.randomUUID(),
          reminderId: created.reminderId,
          expectedRevision: 3,
          notes: 'After fence',
        })
      ).body,
    ).toMatchObject(denied('delivery_may_have_started'))
    expect(await fixture.db.select().from(musicReminder)).toMatchObject([
      { notes: null, albumCoverUrl: null, commandRevision: 3, dispatchState: 'fenced' },
    ])
    expect(await fixture.db.$count(emailDeliveryLogsTable)).toBe(0)
  } finally {
    await app.dispose()
    await fixture[Symbol.asyncDispose]()
  }
}, 30_000)
