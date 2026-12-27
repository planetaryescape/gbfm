import { Effect, Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { audioCreators, audioTable } from '@/db/audio.schema'
import { DatabaseLayer } from '@/db/layer'
import { oauthResource } from '@/db/oauth.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { createWebHandler } from '@/http/routes'
import { McpOperationStoreLayer } from '@/mcp/operations/store'
import { WorkerTracingLive } from '@/runtime/sentry-worker'
import { AppLayer } from '@/runtime/services'
import { ConfigService } from '@/services/config.service'
import { makeRecordingEmailTransport } from '@/services/email-transport.service'
import { PlaylistEnrichmentQueueTestLayer } from '@/services/playlist-enrichment-queue'
import { QRCodeServiceLayer, type QrPdfFetcher } from '@/services/qrcode.service'
import { SitemapCacheLayer } from '@/services/sitemap-cache'
import { SpotifyImportResolverLocalLayer } from '@/services/spotify-import-resolver.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler, testSentryServiceLive } from '@/test/http-handler'

const Envelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(Schema.Unknown),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const publicMixPdf = 'https://cdn.test/user-content/qr-pdfs/qr/public-mix.pdf'

const draftMixPdf = 'https://cdn.test/user-content/qr-pdfs/qr/draft-mix.pdf'

const qrToolNames = ['generate_mix_qr_pdf', 'generate_owned_mix_qr_pdf', 'generate_show_qr_pdf']

const seedQrFixture = async (fixture: Awaited<ReturnType<typeof createEditorialOAuthFixture>>) => {
  await fixture.db.insert(audioTable).values([
    {
      id: 'mix-public',
      slug: 'public-mix',
      title: 'Public Mix',
      type: 'mix',
      url: 'https://media.test/public.mp3',
      content: 'PUBLIC_MIX_CONTENT',
      draft: false,
    },
    {
      id: 'mix-draft',
      slug: 'draft-mix',
      title: 'Draft Mix',
      type: 'mix',
      url: 'https://media.test/draft.mp3',
      content: 'DRAFT_MIX_CONTENT',
      draft: true,
    },
  ])
  await fixture.db.insert(audioCreators).values([
    { audioId: 'mix-public', creatorId: 'owner' },
    { audioId: 'mix-draft', creatorId: 'owner' },
  ])
  await fixture.db.insert(showsTable).values({
    id: 'show-public',
    slug: 'public-show',
    title: 'Public Show',
    content: 'PUBLIC_SHOW_CONTENT',
    draft: false,
  })
  await fixture.db.insert(showCreators).values({ showId: 'show-public', creatorId: 'owner' })
}

const makeFetcher = () => {
  const requests: Array<Request> = []

  const fetcher: QrPdfFetcher = {
    fetch: async (request) => {
      const clone = request.clone()

      const body = Schema.decodeUnknownSync(
        Schema.Struct({ kind: Schema.String, slug: Schema.String }),
      )(await request.json())

      requests.push(clone)
      let url = publicMixPdf

      if (body.kind === 'show') url = 'https://cdn.test/user-content/qr-pdfs/qr/public-show.pdf'
      else if (body.slug === 'draft-mix') url = draftMixPdf

      return Response.json({ url, cached: false })
    },
  }

  return { fetcher, requests }
}

const configLayer = (fixture: Awaited<ReturnType<typeof createEditorialOAuthFixture>>) =>
  Layer.succeed(ConfigService, {
    ...fixture.config,
    auth: {
      ...fixture.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  })

const issueToken = async (
  fixture: Awaited<ReturnType<typeof createEditorialOAuthFixture>>,
  client: Awaited<ReturnType<typeof fixture.register>>,
  actor: string,
  scope: string,
) =>
  Schema.decodeUnknownSync(OAuthTokens)(
    await (await fixture.exchange(client, await fixture.authorize(client, actor, scope))).json(),
  ).access_token

const makeRpc =
  (app: ReturnType<typeof createTestWebHandler>, resourceUrl: string) =>
  (token: Redacted.Redacted, method: string, name?: string, args: Schema.Json = {}) =>
    app.handler(
      new Request(resourceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': method,
          'mcp-name': name ?? '',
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

const createProductionQrApp = (
  fixture: Awaited<ReturnType<typeof createEditorialOAuthFixture>>,
  fetcher: QrPdfFetcher,
) => {
  const email = makeRecordingEmailTransport()

  return createWebHandler({
    appServicesLive: AppLayer({
      database: DatabaseLayer(fixture.db.$client),
      operationStore: McpOperationStoreLayer(fixture.db.$client),
      sitemapCache: SitemapCacheLayer({
        get: async () => null,
        put: async () => undefined,
      }),
      spotifyImportResolver: SpotifyImportResolverLocalLayer,
      playlistEnrichmentQueue: PlaylistEnrichmentQueueTestLayer,
      sentry: testSentryServiceLive,
      tracing: WorkerTracingLive,
      emailTransport: email.layer,
      config: configLayer(fixture),
      qrCode: QRCodeServiceLayer(fetcher),
    }),
  })
}

test('production createTestWebHandler registry filters QR discovery, description and read-only denial', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'content:read creator:read content:publish offline_access'
  const client = await fixture.register(scopes)

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  await seedQrFixture(fixture)

  for (const scope of ['creator:read offline_access', 'content:publish offline_access']) {
    const readerDenied = await fixture.request(
      `/oauth2/authorize?${fixture.authorizationQuery(client, scope)}`,
      undefined,
      'reader',
    )

    expect(readerDenied.status).toBe(403)
  }

  const publicToken = await issueToken(fixture, client, 'owner', 'content:read offline_access')
  const creatorReadToken = await issueToken(fixture, client, 'owner', 'creator:read offline_access')

  const ownedToken = await issueToken(
    fixture,
    client,
    'owner',
    'creator:read content:publish offline_access',
  )

  const bothToken = await issueToken(fixture, client, 'owner', scopes)

  const app = createTestWebHandler(
    fixture.db.$client,
    undefined,
    undefined,
    undefined,
    configLayer(fixture),
  )

  try {
    const rpc = makeRpc(app, fixture.config.mcp.resourceUrl)

    const tools = async (token: Redacted.Redacted) =>
      Schema.decodeUnknownSync(
        Schema.Struct({
          result: Schema.Struct({
            tools: Schema.Array(
              Schema.Struct({
                name: Schema.String,
                description: Schema.String,
              }),
            ),
          }),
        }),
      )(await (await rpc(token, 'tools/list', '')).json()).result.tools

    const names = async (token: Redacted.Redacted) =>
      (await tools(token))
        .map((tool) => tool.name)
        .filter((name) => qrToolNames.includes(name))
        .toSorted()

    expect(await names(publicToken)).toEqual(['generate_mix_qr_pdf', 'generate_show_qr_pdf'])
    expect(await names(creatorReadToken)).toEqual([])
    expect(await names(ownedToken)).toEqual(['generate_owned_mix_qr_pdf'])
    expect(await names(bothToken)).toEqual([...qrToolNames].toSorted())

    const ownedTool = (await tools(ownedToken)).find(
      (tool) => tool.name === 'generate_owned_mix_qr_pdf',
    )

    expect(ownedTool?.description).toContain('WARNING: the cached QR PDF is PUBLIC')
    expect(ownedTool?.description).toContain('does NOT publish the mix')
    expect(ownedTool?.description).toContain('permanent in shared storage')
    expect(ownedTool?.description).toContain('cache cleanup lifecycle')

    const call = async (token: Redacted.Redacted, name: string, args: Schema.Json) => {
      const response = await rpc(token, 'tools/call', name, args)

      expect(response.status).toBe(200)

      return Schema.decodeUnknownSync(Envelope)(await response.json()).result
    }

    const readOnlyDenied = await call(creatorReadToken, 'generate_owned_mix_qr_pdf', {
      slug: 'draft-mix',
    })

    expect(readOnlyDenied).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('access_denied') }],
    })
    expect(JSON.stringify(readOnlyDenied)).not.toMatch(/Draft Mix|draft-mix|unavailable/)

    const missingPublish = await call(publicToken, 'generate_owned_mix_qr_pdf', {
      slug: 'draft-mix',
    })

    expect(missingPublish).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('access_denied') }],
    })

    await Effect.runPromise(fixture.service.disconnect(fixture.userId, client))
    expect((await rpc(bothToken, 'tools/list', '')).status).toBe(401)
  } finally {
    await app.dispose()
  }
}, 30_000)

test('production AppLayer with fixture QR provider seam denies read-only creator with zero generation and allows separately consented owned success', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'content:read creator:read content:publish offline_access'
  const client = await fixture.register(scopes)

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  await seedQrFixture(fixture)

  const publicToken = await issueToken(fixture, client, 'owner', 'content:read offline_access')
  const creatorReadToken = await issueToken(fixture, client, 'owner', 'creator:read offline_access')

  const ownedToken = await issueToken(
    fixture,
    client,
    'owner',
    'creator:read content:publish offline_access',
  )

  const bothToken = await issueToken(fixture, client, 'owner', scopes)
  const { fetcher, requests } = makeFetcher()
  const app = createProductionQrApp(fixture, fetcher)

  try {
    const rpc = makeRpc(app, fixture.config.mcp.resourceUrl)

    const call = async (token: Redacted.Redacted, name: string, args: Schema.Json) => {
      const response = await rpc(token, 'tools/call', name, args)

      expect(response.status).toBe(200)
      expect(response.headers.get('cache-control')).toBe('private, no-store')

      return Schema.decodeUnknownSync(Envelope)(await response.json()).result
    }

    const publicResult = await call(publicToken, 'generate_mix_qr_pdf', { slug: 'public-mix' })

    expect(publicResult.isError).not.toBe(true)
    expect(publicResult.structuredContent).toMatchObject({
      target: { kind: 'mix', slug: 'public-mix' },
      pdf: { url: publicMixPdf, cached: false },
    })
    expect(requests).toHaveLength(1)
    expect(await requests[0]?.json()).toEqual({
      kind: 'mix',
      slug: 'public-mix',
      title: 'Public Mix',
      people: ['owner'],
    })

    const requestsBeforeReadOnlyDenial = requests.length

    const readOnlyDenied = await call(creatorReadToken, 'generate_owned_mix_qr_pdf', {
      slug: 'draft-mix',
    })

    expect(readOnlyDenied).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('access_denied') }],
    })
    expect(requests).toHaveLength(requestsBeforeReadOnlyDenial)
    expect(JSON.stringify(readOnlyDenied)).not.toMatch(/Draft Mix|draft-mix|DROP|media\.test/)

    const draftOwned = await call(ownedToken, 'generate_owned_mix_qr_pdf', { slug: 'draft-mix' })

    expect(draftOwned.isError).not.toBe(true)
    expect(draftOwned.structuredContent).toMatchObject({
      target: { kind: 'mix', slug: 'draft-mix' },
      pdf: { url: draftMixPdf, cached: false },
    })
    expect(requests).toHaveLength(requestsBeforeReadOnlyDenial + 1)
    expect(await requests.at(-1)?.json()).toEqual({
      kind: 'mix',
      slug: 'draft-mix',
      title: 'Draft Mix',
      people: ['owner'],
    })
    expect(JSON.stringify(draftOwned)).not.toMatch(/DRAFT_MIX_CONTENT|media\.test|qr-pdf\.internal/)

    const missingScope = await call(publicToken, 'generate_owned_mix_qr_pdf', {
      slug: 'draft-mix',
    })

    expect(missingScope).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('access_denied') }],
    })
    expect(requests).toHaveLength(requestsBeforeReadOnlyDenial + 1)

    await Effect.runPromise(fixture.service.disconnect(fixture.userId, client))
    expect((await rpc(bothToken, 'tools/list', '')).status).toBe(401)
  } finally {
    await app.dispose()
  }
}, 30_000)
