import { eq, sql } from 'drizzle-orm'
import { Layer, Redacted, Schema } from 'effect'
import { HttpRouter, HttpServer } from 'effect/http'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { DatabaseLayer } from '@/db/layer'
import {
  musicAlbumArtistsTable,
  musicAlbumsTable,
  musicArtistsTable,
  musicLabelCreatorsTable,
  musicLabelsTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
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
import { MusicManualCreateResult } from './contracts'
import { MusicManualCreateHandlersLive, MusicManualCreateToolkit } from './toolkit'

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
      MusicManualCreateToolkit,
      MusicManualCreateHandlersLive.pipe(Layer.provide(base)),
    ).pipe(Layer.provide(services), Layer.provide(HttpServer.layerServices)),
    { disableLogger: true },
  )
}

test('actual OAuth MCP manual creates commit shared records, replay originals, reject changed payloads and keep labels audit-only', async () => {
  await using f = await createEditorialOAuthFixture()
  await f.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))

  const scopes = 'posts:read catalogue:write offline_access'
  const clientId = await f.register(scopes)
  await f.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (await f.exchange(clientId, await f.authorize(clientId, 'owner', scopes))).json(),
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

  const create = async (name: string, args: Schema.Json) => {
    const result = Schema.decodeUnknownSync(Envelope.fields.result)(
      await rpc('tools/call', { name, arguments: args }, tokens.access_token, name),
    )

    expect(result.isError).toBe(false)

    return Schema.decodeUnknownSync(MusicManualCreateResult)(result.structuredContent).result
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

    expect(listing.tools.map((tool) => tool.name).sort()).toEqual([
      'create_album',
      'create_artist',
      'create_label',
      'create_track',
    ])

    const artistInput = {
      requestId: crypto.randomUUID(),
      name: 'Manual Artist',
      slug: 'manual-artist',
      genres: ['jazz', 'ambient', 'jazz'],
    }

    const artist = await create('create_artist', artistInput)
    expect(artist).toMatchObject({
      status: 'applied',
      outcome: {
        result: { status: 'created', reference: { entityType: 'artist' } },
        revision: 0,
      },
    })

    const artistId =
      artist.status === 'applied' || artist.status === 'replayed'
        ? artist.outcome.result.reference.entityId
        : ''

    const artistReplay = await create('create_artist', artistInput)
    expect(artistReplay).toEqual({ ...artist, status: 'replayed' })
    expect(await create('create_artist', { ...artistInput, name: 'Changed payload' })).toEqual({
      status: 'conflict',
    })

    expect(await f.db.select().from(musicArtistsTable)).toMatchObject([
      { id: artistId, name: 'Manual Artist', revision: 0, createdById: 'owner' },
    ])
    expect(
      await f.db
        .select()
        .from(musicArtistsTable)
        .where(eq(musicArtistsTable.name, 'Changed payload')),
    ).toEqual([])

    const albumInput = {
      requestId: crypto.randomUUID(),
      title: 'Manual Album',
      slug: 'manual-album',
      artistIds: [artistId],
      artistNames: ['Wrong Name'],
      genres: ['jazz'],
    }

    const album = await create('create_album', albumInput)
    expect(album).toMatchObject({
      status: 'applied',
      outcome: { result: { status: 'created', reference: { entityType: 'album' } } },
    })

    const albumId =
      album.status === 'applied' || album.status === 'replayed'
        ? album.outcome.result.reference.entityId
        : ''

    expect(
      await f.db.select().from(musicAlbumsTable).where(eq(musicAlbumsTable.id, albumId)),
    ).toMatchObject([{ artistNames: ['Manual Artist'], revision: 0, createdById: 'owner' }])
    expect(
      await f.db
        .select()
        .from(musicAlbumArtistsTable)
        .where(eq(musicAlbumArtistsTable.albumId, albumId)),
    ).toEqual([{ albumId, artistId, role: null, displayOrder: 0 }])

    const track = await create('create_track', {
      requestId: crypto.randomUUID(),
      title: 'Manual Track',
      slug: 'manual-track',
      artistIds: [artistId],
      albumId,
      trackNumber: 2,
    })

    expect(track).toMatchObject({
      status: 'applied',
      outcome: { result: { status: 'created', reference: { entityType: 'track' } } },
    })

    const trackId =
      track.status === 'applied' || track.status === 'replayed'
        ? track.outcome.result.reference.entityId
        : ''

    expect(
      await f.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId)),
    ).toMatchObject([
      {
        artistNames: ['Manual Artist'],
        albumId,
        trackNumber: 2,
        revision: 0,
        createdById: 'owner',
      },
    ])

    const label = await create('create_label', {
      requestId: crypto.randomUUID(),
      name: 'Manual Label',
      slug: 'manual-label',
      content: '',
      genres: ['jazz'],
      tags: ['independent'],
    })

    expect(label).toMatchObject({
      status: 'applied',
      outcome: { result: { status: 'created', reference: { entityType: 'label' } } },
    })

    const labelId =
      label.status === 'applied' || label.status === 'replayed'
        ? label.outcome.result.reference.entityId
        : ''

    expect(
      await f.db.select().from(musicLabelsTable).where(eq(musicLabelsTable.id, labelId)),
    ).toMatchObject([{ createdById: 'owner', revision: 0 }])
    expect(
      await f.db
        .select()
        .from(musicLabelCreatorsTable)
        .where(eq(musicLabelCreatorsTable.labelId, labelId)),
    ).toEqual([])
    expect(await f.db.get(sql`SELECT COUNT(*) AS count FROM mcp_operations`)).toEqual({
      count: 4,
    })

    await f.db.update(oauthAccessToken).set({ revoked: new Date() })

    const denied = await send(
      'tools/call',
      { name: 'create_artist', arguments: artistInput },
      tokens.access_token,
      'create_artist',
    )

    expect(denied.status).toBe(401)
    expect(await denied.text()).toBe('')
  } finally {
    await app.dispose()
  }
}, 30_000)
