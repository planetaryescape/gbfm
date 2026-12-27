import { McpPrincipal } from '@gbfm/core/editorial-mcp'
import { Context, Effect, Layer, Option, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { DatabaseTestLayer, db, d1 } from '@/test/database'

import { McpActor, McpPermission } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { McpOperationStoreLayer } from '../operations/store'
import { composeMcpToolkits, makeMcpLayer } from '../server'
import { ListeningCommandToolHandlersLayer, ListeningCommandToolkit } from './command-tools'
import { ListeningCommandServiceLive } from './commands'
import { SavedMixCommandResult, SavedMixesCommandResult } from './contracts'
import { ListeningReadServiceLive } from './reads'
import { listeningTestSessionAuthority } from './test-session'
import { ListeningToolHandlersLayer, ListeningToolkit } from './tools'

const owner = 'listening-protocol-command-owner'

const config = Schema.decodeUnknownSync(EditorialMcpSettings)({
  readScope: 'posts:read',
  environment: 'test',
  resourceUrl: 'https://fixture.test/mcp',
  frontendUrl: 'https://fixture.test',
})

// Injected-principal protocol proof only. P1 owns real persisted-OAuth composition.
const web = HttpRouter.toWebHandler(
  makeMcpLayer([], composeMcpToolkits(ListeningToolkit, ListeningCommandToolkit)).pipe(
    Layer.provide(
      Layer.mergeAll(
        ListeningToolHandlersLayer.pipe(Layer.provide(ListeningReadServiceLive)),
        ListeningCommandToolHandlersLayer.pipe(Layer.provide(ListeningCommandServiceLive)),
      ),
    ),
    Layer.provide(DatabaseTestLayer),
    Layer.provide(McpOperationStoreLayer(d1)),
    Layer.provide(Layer.succeed(EditorialMcpConfig, config)),
    Layer.provide(HttpServer.layerServices),
  ),
  {
    disableLogger: true,
    middleware: (effect) =>
      Effect.gen(function* () {
        const authority = yield* listeningTestSessionAuthority(owner).pipe(
          Effect.provideService(Database, db),
        )

        return yield* effect.pipe(
          Effect.provideService(CommandAuthority, authority),
          Effect.provideService(
            McpActor,
            yield* Schema.decodeUnknownEffect(McpPrincipal)({
              userId: owner,
              clientId: 'listening-protocol-client',
              scopes: ['listening:read', 'listening:write'],
            }),
          ),
        )
      }),
  },
)

beforeAll(async () => {
  await db
    .insert(user)
    .values({ id: owner, name: 'Fixture', email: 'listening-protocol@example.test', role: 'user' })
  await db.insert(session).values({
    id: `${owner}-session`,
    userId: owner,
    token: `${owner}-token`,
    expiresAt: new Date(Date.now() + 3600000),
    updatedAt: new Date(),
  })
})

afterAll(() => web.dispose())

const rpc = async (method: string, params: Schema.Json) => {
  const parameters = Schema.decodeUnknownSync(Schema.JsonObject)(params)

  const { name } = Schema.decodeUnknownSync(
    Schema.Struct({ name: Schema.optionalKey(Schema.String) }),
  )(parameters)

  const headers = new Headers({
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    'mcp-protocol-version': '2026-07-28',
    'mcp-method': method,
  })

  if (name !== undefined) headers.set('mcp-name', name)

  const response = await web.handler(
    new Request('https://fixture.test/mcp', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method,
        params: {
          ...parameters,
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
    }),
  )

  const text = await response.text()

  if (response.status !== 200) throw new Error(`Unexpected MCP status ${response.status}: ${text}`)

  const payload =
    text.startsWith('event:') || text.startsWith('data:')
      ? text
          .split('\n')
          .find((line) => line.startsWith('data:'))
          ?.slice(5)
      : text

  if (!payload) throw new Error('Missing MCP response')

  const envelope = Schema.decodeUnknownSync(Schema.Struct({ result: Schema.Unknown }))(
    JSON.parse(payload),
  )

  return envelope.result
}

test('all seventeen capabilities discover and commands reject owner/publication excess at tools/call', async () => {
  const listing = Schema.decodeUnknownSync(
    Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
  )(await rpc('tools/list', {}))

  expect(listing.tools.map((tool) => tool.name).sort()).toEqual([
    'create_collection',
    'delete_collection',
    'delete_saved_mix',
    'get_collection',
    'get_saved_mix',
    'list_collection_mixes',
    'list_collections',
    'list_saved_mixes',
    'save_mix',
    'save_mixes',
    'set_collection_membership',
    'set_collection_published',
    'set_listening_published',
    'set_listening_status',
    'update_collection',
    'update_listening_notes',
    'update_listening_title',
  ])
  const requestId = crypto.randomUUID()

  const saveCommand = {
    name: 'save_mix',
    arguments: { requestId, url: 'https://soundcloud.com/l1-protocol/mix', title: 'Private' },
  }

  const commands: ReadonlyArray<{
    readonly name: string
    readonly arguments: Schema.JsonObject
    readonly excesses: ReadonlyArray<Schema.JsonObject>
  }> = [
    {
      name: 'save_mix',
      arguments: saveCommand.arguments,
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'save_mixes',
      arguments: {
        requestId: crypto.randomUUID(),
        items: [{ url: 'https://soundcloud.com/l1-protocol/mixes', title: 'Private batch' }],
      },
      excesses: [
        { published: true },
        { userId: 'victim' },
        {
          items: [
            {
              url: 'https://soundcloud.com/l1-protocol/mixes-nested',
              title: 'Private batch',
              published: true,
            },
          ],
        },
      ],
    },
    {
      name: 'create_collection',
      arguments: { requestId, title: 'Private' },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'update_listening_notes',
      arguments: { requestId, mixId: 'missing', expectedVersion: 'revision:1', notes: '' },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'update_listening_title',
      arguments: { requestId, mixId: 'missing', expectedVersion: 'revision:1', title: 'Private' },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'set_listening_status',
      arguments: {
        requestId,
        mixId: 'missing',
        expectedVersion: 'revision:1',
        status: 'listened',
      },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'set_listening_published',
      arguments: {
        requestId,
        mixId: 'missing',
        expectedVersion: 'revision:1',
        published: true,
      },
      excesses: [{ userId: 'victim' }],
    },
    {
      name: 'delete_saved_mix',
      arguments: { requestId, mixId: 'missing', expectedVersion: 'revision:1' },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'update_collection',
      arguments: {
        requestId,
        collectionId: 'missing',
        expectedVersion: 'revision:1',
        description: '',
      },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'set_collection_published',
      arguments: {
        requestId,
        collectionId: 'missing',
        expectedVersion: 'revision:1',
        published: true,
      },
      excesses: [{ userId: 'victim' }],
    },
    {
      name: 'set_collection_membership',
      arguments: {
        requestId,
        collectionId: 'missing',
        mixId: 'missing',
        expectedVersion: 'revision:1',
        included: false,
      },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
    {
      name: 'delete_collection',
      arguments: { requestId, collectionId: 'missing', expectedVersion: 'revision:1' },
      excesses: [{ published: true }, { userId: 'victim' }],
    },
  ]

  for (const command of commands) {
    for (const excess of command.excesses) {
      const response = Schema.decodeUnknownSync(
        Schema.Struct({
          isError: Schema.Boolean,
          content: Schema.Array(
            Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
          ),
        }),
      )(
        await rpc('tools/call', {
          name: command.name,
          arguments: Object.assign({}, command.arguments, excess),
        }),
      )

      expect(response.isError).toBe(true)
      expect(response.content.map((item) => item.text).join(' ')).toContain(
        'Expected no excess property',
      )
    }
  }

  const saved = Schema.decodeUnknownSync(
    Schema.Struct({ structuredContent: SavedMixCommandResult }),
  )(await rpc('tools/call', saveCommand)).structuredContent

  expect(saved.version).toBe('revision:1')
  expect(Object.keys(saved).sort()).toEqual(['mixId', 'version'])

  const savedBatch = Schema.decodeUnknownSync(
    Schema.Struct({ structuredContent: SavedMixesCommandResult }),
  )(
    await rpc('tools/call', {
      name: 'save_mixes',
      arguments: {
        requestId: crypto.randomUUID(),
        items: [
          { url: 'https://soundcloud.com/l1-protocol/batch', title: 'Batch one' },
          { url: 'https://soundcloud.com/l1-protocol/batch', title: 'Batch duplicate' },
        ],
      },
    }),
  ).structuredContent

  expect(savedBatch).toEqual({ accepted: 2, unique: 1, duplicates: 1 })
})

test('publish-only grants cannot discover deletion tools whose permission requires listening:delete', () => {
  const permissions = Object.values(ListeningCommandToolkit.tools).map((tool) => {
    const permission = Context.getOption(tool.annotations, McpPermission)

    if (Option.isNone(permission)) throw new Error(`Missing permission for ${tool.name}`)

    return { name: tool.name, scopes: permission.value.scopes }
  })

  const scopesFor = (name: string) => permissions.find((item) => item.name === name)?.scopes

  expect(scopesFor('save_mixes')).toEqual(['listening:read', 'listening:write'])
  expect(scopesFor('set_listening_published')).toEqual([
    'listening:read',
    'listening:write',
    'listening:publish',
  ])
  expect(scopesFor('set_collection_published')).toEqual([
    'listening:read',
    'listening:write',
    'listening:publish',
  ])
  expect(scopesFor('delete_saved_mix')).toEqual([
    'listening:read',
    'listening:write',
    'listening:delete',
  ])
  expect(scopesFor('delete_collection')).toEqual([
    'listening:read',
    'listening:write',
    'listening:delete',
  ])

  const publishOnly = new Set(['listening:read', 'listening:write', 'listening:publish'])

  const visible = permissions
    .filter((item) => item.scopes.every((scope) => publishOnly.has(scope)))
    .map((item) => item.name)

  expect(visible).toContain('set_listening_published')
  expect(visible).toContain('set_collection_published')
  expect(visible).not.toContain('delete_saved_mix')
  expect(visible).not.toContain('delete_collection')
})
