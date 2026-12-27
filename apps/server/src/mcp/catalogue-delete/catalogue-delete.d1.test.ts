import { eq } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { DatabaseLayer } from '@/db/layer'
import {
  musicAlbumsTable,
  musicEntityLinksTable,
  musicArtistsTable,
  musicLabelsTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import { oauthAccessToken, oauthResource } from '@/db/oauth.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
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
import { DeleteCatalogueEntityResult } from './contracts'
import { CatalogueDeleteHandlersLayer, CatalogueDeleteToolkit } from './toolkit'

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
      CatalogueDeleteToolkit,
      CatalogueDeleteHandlersLayer.pipe(Layer.provide(base)),
    ).pipe(Layer.provide(services), Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
}

test('actual OAuth MCP catalogue deletes require admin scopes, replay originals and fence revoked or stale retries', async () => {
  await using f = await createEditorialOAuthFixture()
  await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await seedMusicLookups(f.db)
  await f.db.insert(musicArtistsTable).values([
    { id: 'artist-a', name: 'Artist A', slug: 'artist-a' },
    { id: 'artist-b', name: 'Artist B', slug: 'artist-b' },
  ])
  await f.db.insert(musicAlbumsTable).values({ id: 'album-a', title: 'Album A', slug: 'album-a' })
  await f.db.insert(musicTracksTable).values({ id: 'track-a', title: 'Track A', slug: 'track-a' })
  await f.db.insert(musicLabelsTable).values({
    id: 'label-a',
    name: 'Label A',
    slug: 'label-a',
    content: 'PRIVATE LABEL BODY',
  })
  await f.db.insert(musicEntityLinksTable).values({
    id: 'link-artist-a',
    entityType: 'artist',
    entityId: 'artist-a',
    platform: 'website',
    url: 'https://example.test/artist-a',
  })

  const scopes = 'catalogue:read catalogue:delete offline_access'
  await f.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  const clientId = await f.register(scopes)

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (await f.exchange(clientId, await f.authorize(clientId, 'owner', scopes))).json(),
  )

  const readScopes = 'catalogue:read offline_access'
  const readClientId = await f.register(readScopes)

  const readTokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (
      await f.exchange(readClientId, await f.authorize(readClientId, 'owner', readScopes))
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

  const toolNames = async (token = tokens.access_token) => {
    const listing = Schema.decodeUnknownSync(
      Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
    )(await rpc('tools/list', {}, token))

    return listing.tools.map((tool) => tool.name).sort()
  }

  try {
    expect(await toolNames()).toEqual(
      [
        'delete_album',
        'delete_artist',
        'delete_label',
        'delete_track',
        'get_music_entity_for_edit',
      ].sort(),
    )
    expect(await toolNames(readTokens.access_token)).toEqual([])

    const observedArtist = await call('get_music_entity_for_edit', {
      entityType: 'artist',
      entityId: 'artist-a',
    })

    expect(observedArtist.isError).toBe(false)
    expect(observedArtist.structuredContent).toEqual({
      entityType: 'artist',
      entityId: 'artist-a',
      name: 'Artist A',
      slug: 'artist-a',
      revision: 0,
    })

    const observedLabel = await call('get_music_entity_for_edit', {
      entityType: 'label',
      entityId: 'label-a',
    })

    expect(observedLabel.structuredContent).not.toHaveProperty('content')
    expect(JSON.stringify(observedLabel)).not.toContain('PRIVATE LABEL BODY')

    expect(
      await call(
        'delete_artist',
        { entityId: 'artist-a', requestId: crypto.randomUUID(), expectedRevision: 0 },
        readTokens.access_token,
      ),
    ).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('access_denied') }],
    })

    const deleteArtist = {
      entityId: 'artist-a',
      requestId: crypto.randomUUID(),
      expectedRevision: 0,
    }

    const applied = await call('delete_artist', deleteArtist)
    expect(applied.isError).toBe(false)

    const appliedResult = Schema.decodeUnknownSync(DeleteCatalogueEntityResult)(
      applied.structuredContent,
    )

    expect(appliedResult).toMatchObject({
      entityType: 'artist',
      entityId: 'artist-a',
      deleted: true,
      replayed: false,
    })
    const replay = await call('delete_artist', deleteArtist)
    expect(replay.isError).toBe(false)

    const replayResult = Schema.decodeUnknownSync(DeleteCatalogueEntityResult)(
      replay.structuredContent,
    )

    expect(replayResult).toEqual({ ...appliedResult, replayed: true })
    expect(await call('delete_artist', { ...deleteArtist, expectedRevision: 1 })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('conflict') }],
    })
    expect(await call('delete_artist', { ...deleteArtist, entityId: 'artist-b' })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('conflict') }],
    })
    expect(
      await call('delete_artist', { ...deleteArtist, requestId: crypto.randomUUID() }),
    ).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('not_found') }] })

    for (const [name, entityType, entityId] of [
      ['delete_album', 'album', 'album-a'],
      ['delete_track', 'track', 'track-a'],
      ['delete_label', 'label', 'label-a'],
    ] as const) {
      const result = await call(name, {
        entityId,
        requestId: crypto.randomUUID(),
        expectedRevision: 0,
      })

      expect(result.isError).toBe(false)
      expect(result.structuredContent).toMatchObject({
        entityType,
        entityId,
        deleted: true,
        replayed: false,
      })
    }

    await f.db.update(user).set({ role: 'editor' }).where(eq(user.id, 'owner'))

    const downgraded = await send(
      'tools/call',
      {
        name: 'delete_album',
        arguments: {
          entityId: 'album-a',
          requestId: crypto.randomUUID(),
          expectedRevision: 0,
        },
      },
      tokens.access_token,
      'delete_album',
    )

    expect(downgraded.status).toBe(401)
    expect(await downgraded.text()).toBe('')
    await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

    await f.db.update(oauthAccessToken).set({ revoked: new Date() })

    const denied = await send(
      'tools/call',
      {
        name: 'delete_album',
        arguments: { entityId: 'album-a', requestId: crypto.randomUUID(), expectedRevision: 0 },
      },
      tokens.access_token,
      'delete_album',
    )

    expect(denied.status).toBe(401)
    expect(await denied.text()).toBe('')
  } finally {
    await app.dispose()
  }
}, 30_000)
