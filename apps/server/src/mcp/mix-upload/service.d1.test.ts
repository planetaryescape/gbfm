import { createHash } from 'node:crypto'

import { eq, sql } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { Miniflare } from 'miniflare'
import { afterAll, expect, test } from 'vitest'

import { audioCreators, audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { mcpOperations } from '@/db/mcp-operation.schema'
import { oauthAccessToken, oauthResource } from '@/db/oauth.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { R2ObjectStoreClientLayer } from '@/services/storage/r2-object-store-client'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'
import { createTestWebHandler } from '@/test/http-handler'
import { testR2Bucket } from '@/test/r2-bucket'
import { reminderClock } from '@/test/reminder-clock'

import { McpActor } from '../authorization'
import { CommandAuthority, makeOAuthCommandAuthority } from '../command-authority'
import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { McpOperationStoreLayer } from '../operations/store'
import { makeMcpWireResponse, McpWireResponse } from '../wire-response'
import { CreateDraftMixInput, type PrepareMixAudioInput, PreparedMixAudio } from './contracts'
import { MixUploadService, MixUploadServiceLayer } from './service'

const runtime = new Miniflare({
  script: 'export default { fetch() { return new Response() } }',
  modules: true,
  r2Buckets: ['AUDIO'],
})

const bucket = await runtime.getR2Bucket('AUDIO')

afterAll(() => runtime.dispose())

const bytes = Buffer.from('disposable-audio-fixture')

const contentMd5 = createHash('md5').update(bytes).digest('base64')

const uploadInput = (): typeof PrepareMixAudioInput.Type => ({
  requestId: crypto.randomUUID(),
  fileName: 'fixture.mp3',
  contentType: 'audio/mpeg',
  fileSize: bytes.length,
  contentMd5,
})

const harness = async () => {
  const fixture = await createEditorialOAuthFixture()
  const scopes = ['creator:write', 'creator:read', 'assets:upload', 'offline_access']
  await fixture.register()
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes) })
  const clientId = await fixture.register(scopes.join(' '))
  const clock = reminderClock(Date.now())

  const configuration = Layer.succeed(ConfigService, {
    ...fixture.config,
    storage: {
      provider: 'r2' as const,
      region: 'auto',
      accountId: 'fixture-account',
      accessKeyId: Redacted.make('fixture-access'),
      secretAccessKey: Redacted.make('fixture-secret'),
    },
  })

  const binding = testR2Bucket(bucket)

  const storage = R2ObjectStoreClientLayer({ userContent: binding, mixes: binding }).pipe(
    Layer.provide(configuration),
  )

  const layer = MixUploadServiceLayer.pipe(
    Layer.provide(storage),
    Layer.provide(configuration),
    Layer.provide(Layer.succeed(Database, fixture.db)),
    Layer.provide(McpOperationStoreLayer(fixture.database)),
    Layer.provide(
      Layer.succeed(
        EditorialMcpConfig,
        Schema.decodeUnknownSync(EditorialMcpSettings)({
          readScope: 'posts:read',
          environment: 'test',
          resourceUrl: fixture.config.mcp.resourceUrl,
          frontendUrl: fixture.config.urls.frontend,
        }),
      ),
    ),
  )

  const identity = async (actorId: string, granted = scopes) => {
    const tokens = Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(
          clientId,
          await fixture.authorize(clientId, actorId, granted.join(' ')),
        )
      ).json(),
    )

    const principal = await Effect.runPromise(fixture.service.verify(tokens.access_token))

    const authority = await Effect.runPromise(
      makeOAuthCommandAuthority(tokens.access_token, principal).pipe(
        Effect.provideService(Database, fixture.db),
        Effect.provideService(ConfigService, fixture.config),
        Effect.provideService(EditorialOAuth, fixture.service),
      ),
    )

    return { principal, authority, tokens }
  }

  const owner = await identity('owner')
  const other = await identity('other')
  const readonly = await identity('owner', ['creator:read', 'offline_access'])

  const run = <A, E>(
    effect: Effect.Effect<A, E, MixUploadService>,
    actor = owner,
    authority = actor.authority,
  ) =>
    Effect.runPromise(
      withTestLayer(effect, Layer.mergeAll(layer, clock.layer)).pipe(
        Effect.provideService(McpActor, actor.principal),
        Effect.provideService(CommandAuthority, authority),
        Effect.provideService(McpWireResponse, makeMcpWireResponse(1, 'json')),
      ),
    )

  const prepare = (input: typeof PrepareMixAudioInput.Type, actor = owner) =>
    run(
      Effect.flatMap(MixUploadService, (service) => service.prepare(input)),
      actor,
    )

  const create = (input: typeof CreateDraftMixInput.Type, actor = owner) =>
    run(
      Effect.flatMap(MixUploadService, (service) => service.create(input)),
      actor,
    )

  const get = (mixId: string, actor = owner) =>
    run(
      Effect.flatMap(MixUploadService, (service) => service.get({ mixId })),
      actor,
    )

  return {
    ...fixture,
    run,
    prepare,
    create,
    get,
    owner,
    other,
    readonly,
    clock,
    http: () =>
      createTestWebHandler(
        fixture.database,
        undefined,
        storage,
        undefined,
        Layer.succeed(ConfigService, {
          ...fixture.config,
          auth: {
            ...fixture.config.auth,
            betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
          },
        }),
      ),
  }
}

const put = (prepared: typeof PreparedMixAudio.Type) =>
  bucket.put(prepared.upload.key, bytes, {
    httpMetadata: { contentType: 'audio/mpeg' },
    customMetadata: { 'artwork-receipt': prepared.upload.assetId },
    onlyIf: { etagDoesNotMatch: '*' },
    md5: Buffer.from(contentMd5, 'base64'),
  })

test('creates and reads exactly one private draft with ordered repeated tracklist rows', async () => {
  await using f = await harness()
  const upload = uploadInput()
  const [prepared, concurrent] = await Promise.all([f.prepare(upload), f.prepare(upload)])
  expect(concurrent.upload.key).toBe(prepared.upload.key)
  expect(concurrent.upload.assetId).toBe(prepared.upload.assetId)
  expect(prepared.upload.key).toMatch(/^private\/owner\/audio\//)
  expect(new URL(prepared.upload.uploadUrl).searchParams.get('X-Amz-SignedHeaders')).toBe(
    'content-length;content-md5;content-type;host;if-none-match;x-amz-meta-artwork-receipt',
  )
  expect(prepared.upload.headers).toEqual({
    'content-type': 'audio/mpeg',
    'content-length': String(bytes.length),
    'content-md5': contentMd5,
    'if-none-match': '*',
    'x-amz-meta-artwork-receipt': prepared.upload.assetId,
  })
  expect(await f.db.select().from(audioTable)).toHaveLength(0)
  await put(prepared)
  const showId = crypto.randomUUID()
  await f.db.insert(showsTable).values({
    id: showId,
    title: 'Disposable series',
    slug: showId,
    content: '',
    draft: false,
  })
  await f.db.insert(showCreators).values({ showId, creatorId: 'owner' })

  const input = {
    requestId: crypto.randomUUID(),
    upload,
    title: 'Disposable episode',
    content: ':::tracklist\n- First artist\tOpening\n- First artist\tOpening\n- Last\tClosing\n:::',
    showId,
    episodeNumber: 67,
  }

  const [created, retry] = await Promise.all([f.create(input), f.create(input)])
  expect(created.target).toEqual(retry.target)
  expect(created.target).toMatchObject({ kind: 'mix', revision: 0, state: 'unpublished' })
  const read = await f.get(created.target.targetId)
  expect(read.mix).toMatchObject({
    draft: true,
    title: input.title,
    content: input.content,
    showId,
    episodeNumber: 67,
    url: `${f.config.urls.bucketRouter}/user-content/${prepared.upload.key}`,
  })
  expect(await f.db.select().from(audioTable)).toHaveLength(1)
  expect(await f.db.select().from(audioCreators)).toEqual([
    { audioId: read.mix.id, creatorId: 'owner' },
  ])
  expect(await f.db.select().from(uploadAssetsTable)).toMatchObject([
    { status: 'attached', attachedToTable: 'audio', attachedToId: read.mix.id },
  ])
  expect((await f.create(input)).replayed).toBe(true)
  await expect(f.create({ ...input, requestId: crypto.randomUUID() })).rejects.toMatchObject({
    code: 'conflict',
  })
  await expect(f.create({ ...input, title: 'Changed' })).rejects.toMatchObject({ code: 'conflict' })
  await expect(f.get(read.mix.id, f.other)).rejects.toMatchObject({ code: 'not_found' })
  await f.db.update(audioTable).set({ draft: false }).where(eq(audioTable.id, read.mix.id))
  await expect(f.get(read.mix.id)).rejects.toMatchObject({ code: 'not_found' })
  await expect(f.create(input)).rejects.toMatchObject({ code: 'access_denied' })
  const receipts = await f.db.select().from(mcpOperations)
  expect(JSON.stringify(receipts)).not.toContain('X-Amz-Signature')
}, 15_000)

test('rejects missing, mismatched and unowned completed bytes without creating mixes', async () => {
  await using f = await harness()
  const upload = uploadInput()
  const prepared = await f.prepare(upload)
  const input = { requestId: crypto.randomUUID(), upload, title: 'Draft', content: '' }
  await expect(f.create(input)).rejects.toMatchObject({ code: 'invalid_input' })
  await bucket.put(prepared.upload.key, bytes, { customMetadata: { 'artwork-receipt': 'wrong' } })
  await expect(f.create(input)).rejects.toMatchObject({ code: 'invalid_input' })
  await bucket.delete(prepared.upload.key)
  await put(prepared)
  await expect(f.create(input, f.other)).rejects.toMatchObject({ code: 'not_found' })
  await expect(
    f.create({ ...input, upload: { ...upload, fileSize: upload.fileSize + 1 } }),
  ).rejects.toMatchObject({ code: 'invalid_input' })
  await expect(
    f.create({ ...input, showId: crypto.randomUUID(), episodeNumber: 1 }),
  ).rejects.toMatchObject({ code: 'not_found' })
  await expect(f.prepare({ ...upload, fileName: 'changed.mp3' })).rejects.toMatchObject({
    code: 'conflict',
  })
  expect(await f.db.select().from(audioTable)).toHaveLength(0)
})

test('requires write and upload scopes and current account authority even on replay', async () => {
  await using f = await harness()
  const upload = uploadInput()
  await expect(f.prepare(upload, f.readonly)).rejects.toMatchObject({ code: 'access_denied' })
  await f.prepare(upload)
  await f.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
  await expect(f.prepare(upload)).rejects.toMatchObject({ code: 'access_denied' })
})

test('expires upload signing without extending its original deadline', async () => {
  await using f = await harness()
  await f.db
    .update(oauthAccessToken)
    .set({ expiresAt: new Date(f.clock.now() + 60 * 60_000) })
    .where(eq(oauthAccessToken.userId, 'owner'))
  const upload = uploadInput()
  const first = await f.prepare(upload)
  f.clock.advance(60_000)
  const second = await f.prepare(upload)
  expect(second.upload.key).toBe(first.upload.key)
  expect(second.upload.expiresAt).toBe(first.upload.expiresAt)
  const remaining = Number(new URL(second.upload.uploadUrl).searchParams.get('X-Amz-Expires'))
  expect(remaining).toBe(840)
  f.clock.advance(14 * 60_000)
  await expect(f.prepare(upload)).rejects.toMatchObject({ code: 'expired' })
  expect(await f.db.select().from(uploadAssetsTable)).toHaveLength(1)
})

test('rejects upload signing replay after OAuth access expires', async () => {
  await using f = await harness()
  const upload = uploadInput()
  await f.prepare(upload)
  await f.db
    .update(oauthAccessToken)
    .set({ expiresAt: new Date(f.clock.now() + 30_000) })
    .where(eq(oauthAccessToken.userId, 'owner'))
  f.clock.advance(30_000)
  await expect(f.prepare(upload)).rejects.toMatchObject({ code: 'access_denied' })
  expect(await f.db.select().from(uploadAssetsTable)).toHaveLength(1)
})

test('fences draft insertion when persisted authority is no longer live', async () => {
  await using f = await harness()
  const upload = uploadInput()
  const prepared = await f.prepare(upload)
  await put(prepared)
  const input = { requestId: crypto.randomUUID(), upload, title: 'Draft', content: '' }
  await expect(
    f.run(
      Effect.flatMap(MixUploadService, (service) => service.create(input)),
      f.owner,
      {
        checkpoint: () =>
          Effect.succeed({
            actorId: 'owner',
            clientId: f.owner.principal.clientId,
            resource: f.config.mcp.resourceUrl,
            liveGuard: sql`0`,
          }),
      },
    ),
  ).rejects.toMatchObject({ code: 'conflict' })
  expect(await f.db.select().from(audioTable)).toHaveLength(0)
  expect(await f.db.select().from(audioCreators)).toHaveLength(0)
  expect(await f.db.select().from(uploadAssetsTable)).toMatchObject([{ status: 'pending' }])
})

test('strict contracts reject publication, arbitrary URLs, empty titles and oversized audio', () => {
  const input = {
    requestId: crypto.randomUUID(),
    upload: uploadInput(),
    title: 'Draft',
    content: '',
  }

  const parse = Schema.decodeUnknownOption(CreateDraftMixInput, { onExcessProperty: 'error' })

  for (const value of [
    { ...input, draft: false },
    { ...input, url: 'https://example.test/other.mp3' },
    { ...input, creatorIds: ['other'] },
    { ...input, title: ' ' },
    { ...input, upload: { ...input.upload, fileSize: 200 * 1024 * 1024 + 1 } },
  ]) {
    expect(parse(value)._tag).toBe('None')
  }
})

test('production MCP composition discovers scope-filtered tools and prepares a 153 MB direct upload', async () => {
  await using f = await harness()
  const http = f.http()

  const rpc = (
    method: string,
    params: Record<string, Schema.Json>,
    token = f.owner.tokens.access_token,
  ) =>
    http.handler(
      new Request(f.config.mcp.resourceUrl, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
          'mcp-protocol-version': '2026-07-28',
          'mcp-method': method,
          'mcp-name': method === 'tools/call' ? 'prepare_mix_audio_upload' : '',
          authorization: `Bearer ${Redacted.value(token)}`,
        },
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

  const Listing = Schema.Struct({
    result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
  })

  try {
    const listing = Schema.decodeUnknownSync(Listing)(await (await rpc('tools/list', {})).json())
    const listingNames = listing.result.tools.map(({ name }) => name)

    expect(listingNames).toEqual(
      expect.arrayContaining([
        'get_mix_for_edit',
        'update_mix_content',
        'prepare_mix_audio_upload',
        'create_draft_mix',
        'get_draft_mix',
      ]),
    )
    expect(listingNames).not.toContain('create_micro_post')
    expect(listingNames).not.toContain('unpublish_content')

    const reader = Schema.decodeUnknownSync(Listing)(
      await (await rpc('tools/list', {}, f.readonly.tokens.access_token)).json(),
    )

    const readerNames = reader.result.tools.map(({ name }) => name)

    expect(readerNames).toEqual(
      expect.arrayContaining(['get_mix_for_edit', 'get_draft_mix', 'list_creator_drafts']),
    )
    expect(readerNames).not.toContain('update_mix_content')
    expect(readerNames).not.toContain('prepare_mix_audio_upload')
    expect(readerNames).not.toContain('create_draft_mix')
    expect(readerNames).not.toContain('update_creator_metadata')
    const args = { ...uploadInput(), fileSize: 153_599_999 }
    const response = await rpc('tools/call', { name: 'prepare_mix_audio_upload', arguments: args })
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')

    const prepared = Schema.decodeUnknownSync(
      Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedMixAudio }) }),
    )(await response.json()).result.structuredContent

    expect(prepared.upload.fileSize).toBe(153_599_999)
    expect(new URL(prepared.upload.uploadUrl).hostname).toContain('r2.cloudflarestorage.com')

    const denied = await rpc(
      'tools/call',
      { name: 'prepare_mix_audio_upload', arguments: args },
      f.readonly.tokens.access_token,
    )

    expect(await denied.json()).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringContaining('access_denied') }] },
    })
  } finally {
    await http.dispose()
  }
})
