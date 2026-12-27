import { McpPrincipal, type McpScope, OAuthClientId } from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import { eq } from 'drizzle-orm'
import { Context, Effect, Layer, Option, Schema } from 'effect'
import { expect, test } from 'vitest'

import { audioCreators, audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { showCreators, showsTable } from '@/db/show.schema'
import { CryptoLive } from '@/lib/crypto'
import { MdxServiceLayer } from '@/lib/mdx'
import { EditorialMcpSettings } from '@/mcp/model'
import { AudioServiceLayer } from '@/services/audio.service'
import { ConfigService } from '@/services/config.service'
import { QRCodeServiceLayer, type QrPdfFetcher } from '@/services/qrcode.service'
import { ShowServiceLayer } from '@/services/show.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'

import { McpActor, McpPermission } from '../authorization'
import { EditorialMcpConfig } from '../editorial'
import { GenerateMixQrPdfResult, GenerateShowQrPdfResult } from './contracts'
import { QrMcpService, QrMcpServiceLayer } from './service'
import { QrToolkit } from './toolkit'

const publicPdfUrl = 'https://cdn.test/user-content/qr-pdfs/qr/public-mix.pdf'

const makeFetcher = () => {
  const requests: Array<Request> = []
  let response = () => Promise.resolve(Response.json({ url: publicPdfUrl, cached: false }))

  const fetcher: QrPdfFetcher = {
    fetch: (request) => {
      requests.push(request)

      return response()
    },
  }

  return {
    fetcher,
    requests,
    setResponse: (next: () => Promise<Response>) => {
      response = next
    },
  }
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const qrFetch = makeFetcher()

  const endpoint = Schema.decodeUnknownSync(EditorialMcpSettings)({
    readScope: 'posts:read',
    environment: 'local',
    resourceUrl: fixture.config.mcp.resourceUrl,
    frontendUrl: fixture.config.urls.frontend,
  })

  const database = Layer.succeed(Database, fixture.db)

  const base = Layer.mergeAll(
    database,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
    Layer.succeed(EditorialMcpConfig, endpoint),
    CryptoLive,
    MdxServiceLayer,
    UploadAssetServiceLayer.pipe(Layer.provide(database)),
    UnavailableObjectStoreClientLayer,
    QRCodeServiceLayer(qrFetch.fetcher),
  )

  const services = Layer.mergeAll(
    base,
    AudioServiceLayer.pipe(Layer.provide(base)),
    ShowServiceLayer.pipe(Layer.provide(base)),
  )

  const layer = QrMcpServiceLayer.pipe(Layer.provide(services))

  const principal = (userId: string, scopes: ReadonlyArray<McpScope>) =>
    Schema.decodeUnknownSync(McpPrincipal)({
      userId: Schema.decodeUnknownSync(UserId)(userId),
      clientId: Schema.decodeUnknownSync(OAuthClientId)('qr-test-client'),
      scopes,
    })

  const run = <A, E>(effect: Effect.Effect<A, E, QrMcpService>, actor: typeof McpPrincipal.Type) =>
    Effect.runPromise(withTestLayer(effect.pipe(Effect.provideService(McpActor, actor)), layer))

  const result = <A, E>(
    effect: Effect.Effect<A, E, QrMcpService>,
    actor: typeof McpPrincipal.Type,
  ) =>
    Effect.runPromise(
      withTestLayer(Effect.result(effect).pipe(Effect.provideService(McpActor, actor)), layer),
    )

  await fixture.db.insert(audioTable).values([
    {
      id: 'mix-public',
      slug: 'public-mix',
      title: 'Public Mix',
      type: 'mix',
      url: 'https://media.test/public-mix.mp3',
      content: 'PUBLIC_MIX_CONTENT',
      draft: false,
    },
    {
      id: 'mix-draft',
      slug: 'draft-mix',
      title: 'Draft Mix',
      type: 'mix',
      url: 'https://media.test/draft-mix.mp3',
      content: 'DRAFT_MIX_CONTENT',
      draft: true,
    },
  ])
  await fixture.db.insert(audioCreators).values([
    { audioId: 'mix-public', creatorId: 'owner' },
    { audioId: 'mix-draft', creatorId: 'owner' },
  ])
  await fixture.db.insert(showsTable).values([
    {
      id: 'show-public',
      slug: 'public-show',
      title: 'Public Show',
      content: 'PUBLIC_SHOW_CONTENT',
      draft: false,
    },
    {
      id: 'show-draft',
      slug: 'draft-show',
      title: 'Draft Show',
      content: 'DRAFT_SHOW_CONTENT',
      draft: true,
    },
  ])
  await fixture.db.insert(showCreators).values([
    { showId: 'show-public', creatorId: 'owner' },
    { showId: 'show-draft', creatorId: 'owner' },
  ])

  return { fixture, qrFetch, principal, run, result }
}

test('generates public, owned-draft and show QR PDFs through existing visibility and scope rules', async () => {
  const { fixture, qrFetch, principal, run, result } = await setup()
  const reader = principal('reader', ['content:read'])
  const ownerReader = principal('owner', ['content:read', 'creator:read'])
  const creatorReadOnly = principal('owner', ['creator:read'])
  const ownerPublisher = principal('owner', ['creator:read', 'content:publish'])
  const otherPublisher = principal('other', ['creator:read', 'content:publish'])

  const mix = Schema.decodeUnknownSync(GenerateMixQrPdfResult)(
    await run(
      Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf({ slug: 'public-mix' })),
      reader,
    ),
  )

  expect(mix).toEqual({
    endpoint: {
      environment: 'local',
      resourceUrl: fixture.config.mcp.resourceUrl,
      frontendUrl: fixture.config.urls.frontend,
    },
    target: { kind: 'mix', slug: 'public-mix' },
    pdf: { url: publicPdfUrl, cached: false },
  })
  expect(Object.keys(mix).toSorted()).toEqual(['endpoint', 'pdf', 'target'])
  expect(JSON.stringify(mix)).not.toMatch(/PUBLIC_MIX_CONTENT|media\.test|qr-pdf\.internal|token/)

  const mixRequest = await qrFetch.requests[0]?.json()

  expect(mixRequest).toEqual({
    kind: 'mix',
    slug: 'public-mix',
    title: 'Public Mix',
    people: ['owner'],
  })

  qrFetch.setResponse(() =>
    Promise.resolve(
      Response.json({
        url: 'https://cdn.test/user-content/qr-pdfs/qr/public-show.pdf',
        cached: true,
      }),
    ),
  )

  const show = Schema.decodeUnknownSync(GenerateShowQrPdfResult)(
    await run(
      Effect.flatMap(QrMcpService, (service) => service.generateShowQrPdf({ slug: 'public-show' })),
      reader,
    ),
  )

  expect(show).toEqual({
    endpoint: mix.endpoint,
    target: { kind: 'show', slug: 'public-show' },
    pdf: {
      url: 'https://cdn.test/user-content/qr-pdfs/qr/public-show.pdf',
      cached: true,
    },
  })
  expect(await qrFetch.requests[1]?.json()).toEqual({
    kind: 'show',
    slug: 'public-show',
    title: 'Public Show',
    people: ['owner'],
  })
  expect(JSON.stringify(show)).not.toMatch(/PUBLIC_SHOW_CONTENT|media\.test|qr-pdf\.internal/)

  const requestsBeforeHidden = qrFetch.requests.length

  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf({ slug: 'draft-mix' })),
      ownerReader,
    ),
  ).toHaveProperty('failure.code', 'not_found')
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) => service.generateShowQrPdf({ slug: 'draft-show' })),
      ownerReader,
    ),
  ).toHaveProperty('failure.code', 'not_found')
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf({ slug: 'missing-mix' })),
      reader,
    ),
  ).toHaveProperty('failure.code', 'not_found')
  expect(qrFetch.requests.length).toBe(requestsBeforeHidden)

  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf({ slug: 'public-mix' })),
      creatorReadOnly,
    ),
  ).toHaveProperty('failure.code', 'access_denied')

  const requestsBeforeReadOnlyDenial = qrFetch.requests.length

  const readOnlyDenial = await result(
    Effect.flatMap(QrMcpService, (service) => service.generateOwnedMixQrPdf({ slug: 'draft-mix' })),
    creatorReadOnly,
  )

  expect(readOnlyDenial).toHaveProperty('failure.code', 'access_denied')
  expect(JSON.stringify(readOnlyDenial)).not.toMatch(/Draft Mix|draft-mix|PUBLIC_MIX_CONTENT/)
  expect(qrFetch.requests.length).toBe(requestsBeforeReadOnlyDenial)

  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) =>
        service.generateOwnedMixQrPdf({ slug: 'draft-mix' }),
      ),
      ownerPublisher,
    ),
  ).toMatchObject({
    success: {
      target: { kind: 'mix', slug: 'draft-mix' },
    },
  })
  expect(await qrFetch.requests[2]?.json()).toEqual({
    kind: 'mix',
    slug: 'draft-mix',
    title: 'Draft Mix',
    people: ['owner'],
  })
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) =>
        service.generateOwnedMixQrPdf({ slug: 'draft-mix' }),
      ),
      otherPublisher,
    ),
  ).toHaveProperty('failure.code', 'not_found')
  expect(qrFetch.requests.length).toBe(requestsBeforeReadOnlyDenial + 1)
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) =>
        service.generateOwnedMixQrPdf({ slug: 'draft-mix' }),
      ),
      principal('reader', ['creator:read', 'content:publish']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) =>
        service.generateOwnedMixQrPdf({ slug: 'public-mix' }),
      ),
      ownerPublisher,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  const extra = { slug: 'public-mix', extra: true }
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf(extra)),
      reader,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')

  await fixture.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
  const requestsBeforeBan = qrFetch.requests.length
  expect(
    await result(
      Effect.flatMap(QrMcpService, (service) =>
        service.generateOwnedMixQrPdf({ slug: 'draft-mix' }),
      ),
      ownerPublisher,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(qrFetch.requests.length).toBe(requestsBeforeBan)
})

test('rejects credential-bearing or malformed QR URLs and never exposes raw worker failures', async () => {
  const { qrFetch, principal, result } = await setup()
  const reader = principal('reader', ['content:read'])

  qrFetch.setResponse(() =>
    Promise.resolve(
      Response.json({
        url: 'https://user:pass@cdn.test/user-content/qr-pdfs/qr/public-mix.pdf?token=SECRET_QUERY',
        cached: false,
      }),
    ),
  )

  const credentialed = await result(
    Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf({ slug: 'public-mix' })),
    reader,
  )

  expect(credentialed).toHaveProperty('failure.code', 'unavailable')
  expect(JSON.stringify(credentialed)).not.toMatch(
    /user:pass|SECRET_QUERY|public-mix\.pdf|cdn\.test/,
  )

  qrFetch.setResponse(() => Promise.resolve(Response.json({ unexpected: true })))

  const malformed = await result(
    Effect.flatMap(QrMcpService, (service) => service.generateShowQrPdf({ slug: 'public-show' })),
    reader,
  )

  expect(malformed).toHaveProperty('failure.code', 'unavailable')
  expect(JSON.stringify(malformed)).not.toContain('unexpected')

  qrFetch.setResponse(() =>
    Promise.resolve(Response.json({ url: 'https://cdn.test/with#fragment', cached: false })),
  )

  const fragmented = await result(
    Effect.flatMap(QrMcpService, (service) => service.generateShowQrPdf({ slug: 'public-show' })),
    reader,
  )

  expect(fragmented).toHaveProperty('failure.code', 'unavailable')
  expect(JSON.stringify(fragmented)).not.toContain('fragment')

  qrFetch.setResponse(() => Promise.resolve(new Response('upstream failure', { status: 500 })))

  const failed = await result(
    Effect.flatMap(QrMcpService, (service) => service.generateMixQrPdf({ slug: 'public-mix' })),
    reader,
  )

  expect(failed).toHaveProperty('failure.code', 'unavailable')
  expect(JSON.stringify(failed)).not.toMatch(/500|upstream|qr-pdf\.internal/)
})

test('owned QR advertises publish consent and public draft metadata disclosure', () => {
  const tool = QrToolkit.tools.generate_owned_mix_qr_pdf
  const permission = Context.getOption(tool.annotations, McpPermission)

  expect(Option.getOrThrow(permission).scopes).toEqual(['creator:read', 'content:publish'])

  expect(tool.description).toContain('WARNING: the cached QR PDF is PUBLIC')
  expect(tool.description).toContain('slug, title and creator names')
  expect(tool.description).toContain('does NOT publish the mix')
  expect(tool.description).toContain('permanent in shared storage')
  expect(tool.description).toContain('cache cleanup lifecycle')
})
