import { eq, sql } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { DatabaseLayer } from '@/db/layer'
import { musicAlbumsTable, musicArtistsTable, musicTracksTable } from '@/db/music-entity.schema'
import { oauthAccessToken, oauthResource } from '@/db/oauth.schema'
import { makeMcpRoutes } from '@/http/editorial-mcp.routes'
import { AuthLive } from '@/lib/auth'
import { MdxServiceLayer } from '@/lib/mdx'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuthLive } from '@/services/editorial-oauth.service'
import { EmailDeliveryLive } from '@/services/email-delivery.service'
import { RecordingEmailTransportLayer } from '@/services/email-transport.service'
import { PostServiceLayer } from '@/services/post.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'

import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { McpOperationStoreLayer } from '../operations/store'
import { MusicEditApplyHandlersLayer, MusicEditApplyResult, MusicEditApplyToolkit } from './apply'

const Envelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.Boolean,
    structuredContent: Schema.optionalKey(Schema.Json),
    content: Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.String })),
  }),
})

const protocol = (f: Awaited<ReturnType<typeof createEditorialOAuthFixture>>) => {
  const base = Layer.mergeAll(
    Layer.succeed(ConfigService, {
      ...f.config,
      auth: { ...f.config.auth, betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars' },
    }),
    MdxServiceLayer,
    UploadAssetServiceLayer,
    UnavailableObjectStoreClientLayer,
    McpOperationStoreLayer(f.database),
    Layer.succeed(
      EditorialMcpConfig,
      Schema.decodeUnknownSync(EditorialMcpSettings)({
        readScope: 'posts:read',
        environment: 'local',
        resourceUrl: f.config.mcp.resourceUrl,
        frontendUrl: f.config.urls.frontend,
      }),
    ),
  ).pipe(Layer.provideMerge(DatabaseLayer(f.database)))

  const email = EmailDeliveryLive.pipe(
    Layer.provide(RecordingEmailTransportLayer),
    Layer.provide(base),
  )

  const services = Layer.mergeAll(
    base,
    PostServiceLayer.pipe(Layer.provide(base)),
    EditorialOAuthLive.pipe(Layer.provide(base)),
    AuthLive.pipe(Layer.provide(email), Layer.provide(base)),
  )

  return HttpRouter.toWebHandler(
    makeMcpRoutes(
      MusicEditApplyToolkit,
      MusicEditApplyHandlersLayer.pipe(Layer.provide(base)),
    ).pipe(Layer.provide(services), Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
}

test('actual OAuth MCP apply executes guarded edits, replays originals, rejects stale and mismatched references, and denies revocation', async () => {
  await using f = await createEditorialOAuthFixture()
  await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await f.db.insert(musicAlbumsTable).values({
    id: 'apply-album',
    title: 'Album',
    slug: 'apply-album',
    albumType: 'LP',
    artistNames: [],
  })
  await f.db.insert(musicArtistsTable).values({
    id: 'apply-artist',
    name: 'Artist',
    slug: 'apply-artist',
  })
  await f.db.insert(musicTracksTable).values({
    id: 'apply-track',
    title: 'Track',
    slug: 'apply-track',
    artistNames: [],
  })

  const scopes = 'posts:read catalogue:write offline_access'
  const clientId = await f.register(scopes)
  await f.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (await f.exchange(clientId, await f.authorize(clientId, 'owner', scopes))).json(),
  )

  const readClientId = await f.register('posts:read offline_access')

  const readTokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await f.exchange(
        readClientId,
        await f.authorize(readClientId, 'owner', 'posts:read offline_access'),
      )
    ).json(),
  )

  const app = protocol(f)

  const send = (
    method: string,
    params: Record<string, Schema.Json>,
    token = tokens.access_token,
    name?: string,
  ) => {
    const headers = new Headers({
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': method,
      authorization: `Bearer ${Redacted.value(token)}`,
    })

    if (name !== undefined) headers.set('mcp-name', name)

    return app.handler(
      new Request(f.config.mcp.resourceUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method,
          params: {
            ...params,
            _meta: {
              'io.modelcontextprotocol/protocolVersion': '2026-07-28',
              'io.modelcontextprotocol/clientCapabilities': {},
            },
          },
        }),
      }),
    )
  }

  const rpc = async (
    method: string,
    params: Record<string, Schema.Json>,
    token = tokens.access_token,
    name?: string,
  ) => {
    const response = await send(method, params, token, name)
    const text = await response.text()
    expect(response.status).toBe(200)

    return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ result: Schema.Json })))(
      text,
    ).result
  }

  const call = async (name: string, args: Schema.Json, token = tokens.access_token) =>
    Schema.decodeUnknownSync(Envelope.fields.result)(
      await rpc('tools/call', { name, arguments: args }, token, name),
    )

  const apply = async (args: Schema.Json, token = tokens.access_token) => {
    const result = await call('apply_metadata_changes', args, token)
    expect(result.isError).toBe(false)

    return Schema.decodeUnknownSync(MusicEditApplyResult)(result.structuredContent).result
  }

  try {
    const listing = Schema.decodeUnknownSync(
      Schema.Struct({
        tools: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            outputSchema: Schema.Struct({ type: Schema.Literal('object') }),
          }),
        ),
      }),
    )(await rpc('tools/list', {}))

    expect(listing.tools.map((tool) => tool.name)).toEqual(['apply_metadata_changes'])

    const readListing = Schema.decodeUnknownSync(
      Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
    )(await rpc('tools/list', {}, readTokens.access_token))

    expect(readListing.tools).toEqual([])
    expect(
      await call(
        'apply_metadata_changes',
        {
          requestId: crypto.randomUUID(),
          expectedRevision: 0,
          references: [],
          change: { operation: 'set_album_type', entityId: 'apply-album', albumType: 'EP' },
        },
        readTokens.access_token,
      ),
    ).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('access_denied') }],
    })

    const input = {
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
      references: [],
      change: { operation: 'set_album_type', entityId: 'apply-album', albumType: 'EP' },
    }

    const applied = await apply(input)
    expect(applied).toMatchObject({
      status: 'applied',
      outcome: {
        result: {
          operation: 'set_album_type',
          entityType: 'album',
          entityId: 'apply-album',
          after: 'EP',
          changed: true,
        },
        revision: { entityType: 'album', entityId: 'apply-album', revision: 1 },
      },
    })
    const replay = await apply(input)
    expect(replay).toEqual({ ...applied, status: 'replayed' })

    expect(
      await apply({
        ...input,
        change: { operation: 'set_album_type', entityId: 'apply-album', albumType: 'single' },
      }),
    ).toEqual({ status: 'conflict' })

    expect(
      await apply({
        ...input,
        requestId: crypto.randomUUID(),
        change: { operation: 'set_album_type', entityId: 'apply-album', albumType: 'single' },
      }),
    ).toEqual({ status: 'conflict' })

    expect(
      await apply({
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        references: [{ entityType: 'artist', entityId: 'apply-artist', expectedRevision: 9 }],
        change: {
          operation: 'set_artist_credit',
          entityType: 'album',
          entityId: 'apply-album',
          artistId: 'apply-artist',
          role: 'primary',
          displayOrder: 0,
        },
      }),
    ).toEqual({ status: 'conflict' })

    expect(
      await apply({
        requestId: crypto.randomUUID(),
        expectedRevision: 1,
        references: [{ entityType: 'artist', entityId: 'apply-artist', expectedRevision: 0 }],
        change: {
          operation: 'set_artist_credit',
          entityType: 'album',
          entityId: 'apply-album',
          artistId: 'apply-artist',
          role: 'primary',
          displayOrder: 0,
        },
      }),
    ).toMatchObject({
      status: 'applied',
      outcome: { revision: { revision: 2 }, result: { changed: true } },
    })

    const album = await f.db
      .select({ albumType: musicAlbumsTable.albumType, revision: musicAlbumsTable.revision })
      .from(musicAlbumsTable)
      .where(eq(musicAlbumsTable.id, 'apply-album'))

    expect(album).toEqual([{ albumType: 'EP', revision: 2 }])
    expect(await f.db.get(sql`SELECT COUNT(*) AS count FROM mcp_operations`)).toEqual({
      count: 2,
    })
    expect(await f.db.select().from(musicTracksTable)).toHaveLength(1)

    await f.db.update(oauthAccessToken).set({ revoked: new Date() })

    const denied = await send(
      'tools/call',
      {
        name: 'apply_metadata_changes',
        arguments: input,
      },
      tokens.access_token,
      'apply_metadata_changes',
    )

    expect(denied.status).toBe(401)
    expect(await denied.text()).toBe('')
    expect(await f.db.get(sql`SELECT COUNT(*) AS count FROM mcp_operations`)).toEqual({
      count: 2,
    })
  } finally {
    await app.dispose()
  }
}, 30_000)
