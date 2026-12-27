import { eq, sql } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { audioArtists, audioCreators, audioTable } from '@/db/audio.schema'
import { session, user } from '@/db/auth.schema'
import { replaceEntityLabels } from '@/db/labels'
import { Database } from '@/db/layer'
import { mcpOperations } from '@/db/mcp-operation.schema'
import { musicArtistsTable } from '@/db/music-entity.schema'
import { oauthAccessToken, oauthResource } from '@/db/oauth.schema'
import { showsTable } from '@/db/show.schema'
import { MdxServiceLayer } from '@/lib/mdx'
import { AudioServiceLayer } from '@/services/audio.service'
import { ConfigService } from '@/services/config.service'
import { EditorialOAuth } from '@/services/editorial-oauth.service'
import { UnavailableObjectStoreClientLayer } from '@/services/storage/object-store-client'
import { UploadAssetServiceLayer } from '@/services/upload-asset.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'
import { createTestWebHandler } from '@/test/http-handler'
import { reminderClock } from '@/test/reminder-clock'

import { McpActor } from '../authorization'
import { CommandAuthority, makeOAuthCommandAuthority } from '../command-authority'
import { EditorialMcpConfig } from '../editorial'
import { EditorialMcpSettings } from '../model'
import { McpOperationStoreLayer } from '../operations/store'
import { makeMcpWireResponse, McpWireResponse } from '../wire-response'
import {
  type GetMixForEditInput,
  MixForEditResult,
  UpdateMixContentInput,
  UpdateMixContentResult,
} from './contracts'
import { MixEditService, MixEditServiceLayer } from './service'

const harness = async () => {
  const fixture = await createEditorialOAuthFixture()
  const scopes = ['creator:read', 'creator:write', 'offline_access']
  await fixture.register()
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes) })
  await fixture.db.insert(user).values({
    id: 'admin-editor',
    name: 'Admin Editor',
    email: 'admin-editor@example.com',
    emailVerified: true,
    role: 'admin',
  })
  await fixture.db.insert(session).values({
    id: 'admin-editor-session',
    token: 'admin-editor-session-token',
    userId: 'admin-editor',
    expiresAt: new Date(Date.now() + 3_600_000),
    createdAt: new Date(),
    updatedAt: new Date(),
  })

  const clientId = await fixture.register(scopes.join(' '))
  const clock = reminderClock(Date.now())

  const configuration = Layer.succeed(ConfigService, {
    ...fixture.config,
    auth: {
      ...fixture.config.auth,
      betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
    },
  })

  const dbLayer = Layer.succeed(Database, fixture.db)

  const audioLayer = AudioServiceLayer.pipe(
    Layer.provide(MdxServiceLayer),
    Layer.provide(UnavailableObjectStoreClientLayer),
    Layer.provide(UploadAssetServiceLayer),
    Layer.provide(configuration),
    Layer.provide(dbLayer),
  )

  const layer = MixEditServiceLayer.pipe(
    Layer.provide(audioLayer),
    Layer.provide(dbLayer),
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
  const admin = await identity('admin-editor')
  const readonly = await identity('owner', ['creator:read', 'offline_access'])

  const run = <A, E>(
    effect: Effect.Effect<A, E, MixEditService>,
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

  const get = (input: typeof GetMixForEditInput.Type, actor = owner) =>
    run(
      Effect.flatMap(MixEditService, (service) => service.get(input)),
      actor,
    )

  const updateContent = (input: typeof UpdateMixContentInput.Type, actor = owner) =>
    run(
      Effect.flatMap(MixEditService, (service) => service.updateContent(input)),
      actor,
    )

  const seedMix = async (options?: {
    readonly id?: string
    readonly slug?: string
    readonly draft?: boolean
    readonly content?: string
    readonly type?: 'mix' | 'track' | 'misc'
    readonly creatorId?: string
  }) => {
    const id = options?.id ?? crypto.randomUUID()
    const slug = options?.slug ?? `mix-${id.slice(0, 8)}`
    const showId = crypto.randomUUID()
    const artistId = `artist-${id.slice(0, 8)}`

    await fixture.db.insert(showsTable).values({
      id: showId,
      title: 'Late Night Radio',
      slug: `show-${id.slice(0, 8)}`,
      content: '',
      draft: false,
    })

    await fixture.db.insert(musicArtistsTable).values({
      id: artistId,
      name: 'Guest Selector',
      slug: artistId,
    })

    await fixture.db.insert(audioTable).values({
      id,
      slug,
      title: 'Published Episode',
      description: 'Original description',
      content: options?.content ?? 'Original notes',
      type: options?.type ?? 'mix',
      url: 'https://cdn.example.com/mixes/episode-01.mp3',
      thumbnailUrl: 'https://cdn.example.com/artwork/cover.jpg',
      bannerImageUrl: 'https://cdn.example.com/artwork/banner.jpg',
      draft: options?.draft ?? false,
      showId,
      episodeNumber: 12,
      playCount: 42,
      revision: 3,
      createdAt: new Date(1_700_000_000_000),
      updatedAt: new Date(1_700_000_000_000),
    })

    await fixture.db.insert(audioCreators).values({
      audioId: id,
      creatorId: options?.creatorId ?? 'owner',
    })

    await fixture.db.insert(audioArtists).values({
      audioId: id,
      artistId,
      position: 0,
    })

    await replaceEntityLabels(fixture.db, 'audio', id, { tags: ['dub', 'ambient'] })

    return { id, slug, showId, artistId }
  }

  return {
    ...fixture,
    clientId,
    clock,
    owner,
    other,
    admin,
    readonly,
    run,
    get,
    updateContent,
    seedMix,
    http: () =>
      createTestWebHandler(fixture.database, undefined, undefined, undefined, configuration),
  }
}

test('owner reads and updates published and draft mix content while preserving all other fields', async () => {
  await using f = await harness()
  const published = await f.seedMix({ draft: false, slug: 'live-mix-01' })
  const draft = await f.seedMix({ draft: true, slug: 'draft-mix-01' })

  const bySlug = await f.get({ slug: published.slug })
  const byId = await f.get({ id: published.id })

  expect(bySlug).toEqual(byId)
  expect(bySlug.mix).toEqual({
    id: published.id,
    slug: published.slug,
    title: 'Published Episode',
    content: 'Original notes',
    draft: false,
    revision: 3,
  })

  const tracklist =
    'Recorded live in Cape Town.\n\n:::tracklist\n- 00:00 Halftribe\tIntro\n- 04:12 Purelink\tKite Scene\n:::'

  const updated = await f.updateContent({
    requestId: crypto.randomUUID(),
    slug: published.slug,
    expectedRevision: bySlug.mix.revision,
    content: tracklist,
  })

  expect(updated).toMatchObject({
    status: 'applied',
    replayed: false,
    mix: {
      id: published.id,
      slug: published.slug,
      title: 'Published Episode',
      draft: false,
      revision: 4,
    },
  })

  const reread = await f.get({ id: published.id })
  expect(reread.mix.content).toBe(tracklist)
  expect(reread.mix.revision).toBe(4)

  const [row] = await f.db.select().from(audioTable).where(eq(audioTable.id, published.id))
  expect(row).toMatchObject({
    id: published.id,
    slug: published.slug,
    title: 'Published Episode',
    description: 'Original description',
    content: tracklist,
    type: 'mix',
    url: 'https://cdn.example.com/mixes/episode-01.mp3',
    thumbnailUrl: 'https://cdn.example.com/artwork/cover.jpg',
    bannerImageUrl: 'https://cdn.example.com/artwork/banner.jpg',
    draft: false,
    showId: published.showId,
    episodeNumber: 12,
    playCount: 42,
    revision: 4,
    createdAt: new Date(1_700_000_000_000),
  })
  expect(
    await f.db.select().from(audioCreators).where(eq(audioCreators.audioId, published.id)),
  ).toEqual([{ audioId: published.id, creatorId: 'owner' }])
  expect(
    await f.db.select().from(audioArtists).where(eq(audioArtists.audioId, published.id)),
  ).toEqual([{ audioId: published.id, artistId: published.artistId, position: 0 }])

  const updatedDraft = await f.updateContent({
    requestId: crypto.randomUUID(),
    id: draft.id,
    expectedRevision: 3,
    content: 'Updated draft notes',
  })

  expect(updatedDraft.mix.draft).toBe(true)
  expect(updatedDraft.mix.revision).toBe(4)
  expect((await f.get({ id: draft.id })).mix.content).toBe('Updated draft notes')
}, 15_000)

test('admin can read and update another creator mix, non-owner creator cannot, and demoted admin cannot replay', async () => {
  await using f = await harness()
  const mix = await f.seedMix({ draft: false, slug: 'owned-by-owner' })
  const track = await f.seedMix({ draft: false, slug: 'not-a-mix', type: 'track' })

  await expect(f.get({ slug: mix.slug }, f.other)).rejects.toMatchObject({ code: 'access_denied' })
  await expect(
    f.updateContent(
      {
        requestId: crypto.randomUUID(),
        slug: mix.slug,
        expectedRevision: 3,
        content: 'Unauthorized edit',
      },
      f.other,
    ),
  ).rejects.toMatchObject({ code: 'access_denied' })

  expect(await f.db.select().from(mcpOperations)).toHaveLength(0)
  expect((await f.get({ id: mix.id })).mix.content).toBe('Original notes')

  await expect(f.get({ slug: track.slug })).rejects.toMatchObject({ code: 'not_found' })
  await expect(
    f.updateContent({
      requestId: crypto.randomUUID(),
      id: track.id,
      expectedRevision: 3,
      content: 'Track edit rejected',
    }),
  ).rejects.toMatchObject({ code: 'not_found' })

  const adminRead = await f.get({ slug: mix.slug }, f.admin)
  expect(adminRead.mix.id).toBe(mix.id)

  const adminEdit = {
    requestId: crypto.randomUUID(),
    id: mix.id,
    expectedRevision: adminRead.mix.revision,
    content: 'Admin added tracklist',
  }

  const applied = await f.updateContent(adminEdit, f.admin)
  expect(applied.mix.revision).toBe(4)
  expect(applied.replayed).toBe(false)
  expect(await f.db.select().from(audioCreators).where(eq(audioCreators.audioId, mix.id))).toEqual([
    { audioId: mix.id, creatorId: 'owner' },
  ])

  const replayed = await f.updateContent(adminEdit, f.admin)
  expect(replayed).toEqual({ ...applied, replayed: true })

  await f.db.update(user).set({ role: 'creator' }).where(eq(user.id, 'admin-editor'))
  await expect(f.updateContent(adminEdit, f.admin)).rejects.toMatchObject({
    code: 'access_denied',
  })
}, 15_000)

test('enforces stale revision conflicts, safe retries, changed-payload conflicts and expiry', async () => {
  await using f = await harness()
  const mix = await f.seedMix({ draft: false, slug: 'versioned-mix' })

  await expect(
    f.updateContent({
      requestId: crypto.randomUUID(),
      id: mix.id,
      expectedRevision: 2,
      content: 'Stale write',
    }),
  ).rejects.toMatchObject({ code: 'conflict' })

  expect((await f.get({ id: mix.id })).mix.content).toBe('Original notes')

  const firstInput = {
    requestId: crypto.randomUUID(),
    id: mix.id,
    expectedRevision: 3,
    content: 'First tracklist',
  }

  const [first, concurrent] = await Promise.all([
    f.updateContent(firstInput),
    f.updateContent(firstInput),
  ])

  expect(first.mix.revision).toBe(4)
  expect(concurrent.mix.revision).toBe(4)
  expect(first.replayed !== concurrent.replayed).toBe(true)

  await expect(
    f.updateContent({ ...firstInput, content: 'Different content same requestId' }),
  ).rejects.toMatchObject({ code: 'conflict' })

  const second = await f.updateContent({
    requestId: crypto.randomUUID(),
    id: mix.id,
    expectedRevision: 4,
    content: 'Second tracklist',
  })

  expect(second.mix.revision).toBe(5)

  const staleReplay = await f.updateContent(firstInput)
  expect(staleReplay.replayed).toBe(true)
  expect(staleReplay.mix.revision).toBe(4)
  expect((await f.get({ id: mix.id })).mix.content).toBe('Second tracklist')

  await f.db
    .update(oauthAccessToken)
    .set({ expiresAt: new Date(f.clock.now() + 48 * 60 * 60 * 1000) })
    .where(eq(oauthAccessToken.userId, 'owner'))
  await f.db
    .update(session)
    .set({ expiresAt: new Date(f.clock.now() + 48 * 60 * 60 * 1000) })
    .where(eq(session.userId, 'owner'))

  f.clock.advance(24 * 60 * 60 * 1000)
  await expect(f.updateContent(firstInput)).rejects.toMatchObject({ code: 'expired' })
  expect((await f.get({ id: mix.id })).mix.content).toBe('Second tracklist')
}, 15_000)

test('rejects invalid input, missing write scope and revoked live authority', async () => {
  await using f = await harness()
  const mix = await f.seedMix({ draft: false, slug: 'guarded-mix' })

  expect((await f.get({ slug: mix.slug }, f.readonly)).mix.id).toBe(mix.id)
  await expect(
    f.updateContent(
      {
        requestId: crypto.randomUUID(),
        slug: mix.slug,
        expectedRevision: 3,
        content: 'Readonly cannot write',
      },
      f.readonly,
    ),
  ).rejects.toMatchObject({ code: 'access_denied' })

  await expect(
    f.updateContent({
      requestId: crypto.randomUUID(),
      slug: mix.slug,
      expectedRevision: 3,
      content: '<UnsupportedJsx />',
    }),
  ).rejects.toMatchObject({ code: 'invalid_input' })

  await expect(
    f.run(
      Effect.flatMap(MixEditService, (service) =>
        service.updateContent({
          requestId: crypto.randomUUID(),
          id: mix.id,
          expectedRevision: 3,
          content: 'Fenced write',
        }),
      ),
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

  expect((await f.get({ id: mix.id })).mix.content).toBe('Original notes')

  const parse = Schema.decodeUnknownOption(UpdateMixContentInput, { onExcessProperty: 'error' })

  for (const invalid of [
    { requestId: crypto.randomUUID(), expectedRevision: 3, content: 'Missing target' },
    {
      requestId: crypto.randomUUID(),
      id: mix.id,
      slug: mix.slug,
      expectedRevision: 3,
      content: 'Both targets',
    },
    {
      requestId: crypto.randomUUID(),
      id: mix.id,
      expectedRevision: 3,
      content: 'Extra field',
      draft: true,
    },
    {
      requestId: crypto.randomUUID(),
      id: mix.id,
      expectedRevision: 3,
      content: 'Extra url',
      url: 'https://evil.example/a.mp3',
    },
    {
      requestId: crypto.randomUUID(),
      id: mix.id,
      expectedRevision: 3,
      content: 'Extra artwork',
      thumbnailUrl: 'https://evil.example/a.png',
    },
    {
      requestId: crypto.randomUUID(),
      id: mix.id,
      expectedRevision: 3,
      content: 'Extra creators',
      creatorIds: ['other'],
    },
  ]) {
    expect(parse(invalid)._tag).toBe('None')
  }
}, 15_000)

test('production MCP HTTP route discovers, describes and executes mix edit tools with OAuth', async () => {
  await using f = await harness()
  const mix = await f.seedMix({ draft: false, slug: 'http-live-mix' })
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
          'mcp-name': Schema.is(Schema.String)(params.name) ? params.name : '',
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
    result: Schema.Struct({
      tools: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
    }),
  })

  try {
    const listed = Schema.decodeUnknownSync(Listing)(await (await rpc('tools/list', {})).json())
    const listedNames = listed.result.tools.map(({ name }) => name)

    expect(listedNames).toEqual(
      expect.arrayContaining(['get_mix_for_edit', 'update_mix_content', 'get_draft_mix']),
    )
    expect(listedNames).not.toContain('prepare_mix_audio_upload')
    expect(listedNames).not.toContain('create_draft_mix')

    const updateTool = listed.result.tools.find(({ name }) => name === 'update_mix_content')
    expect(updateTool?.description).toContain('immediately change live pages')

    const readRes = await rpc('tools/call', {
      name: 'get_mix_for_edit',
      arguments: { slug: mix.slug },
    })

    expect(readRes.status).toBe(200)
    expect(readRes.headers.get('cache-control')).toBe('private, no-store')

    const readBody = Schema.decodeUnknownSync(
      Schema.Struct({ result: Schema.Struct({ structuredContent: MixForEditResult }) }),
    )(await readRes.json()).result.structuredContent

    expect(readBody.mix.revision).toBe(3)

    const editRes = await rpc('tools/call', {
      name: 'update_mix_content',
      arguments: {
        requestId: crypto.randomUUID(),
        slug: mix.slug,
        expectedRevision: readBody.mix.revision,
        content: ':::tracklist\n- 00:00 Artist\tTrack\n:::',
      },
    })

    expect(editRes.status).toBe(200)
    expect(editRes.headers.get('cache-control')).toBe('private, no-store')

    const edited = Schema.decodeUnknownSync(
      Schema.Struct({ result: Schema.Struct({ structuredContent: UpdateMixContentResult }) }),
    )(await editRes.json()).result.structuredContent

    expect(edited.mix.revision).toBe(4)
    expect(edited.mix.draft).toBe(false)

    const deniedRes = await rpc(
      'tools/call',
      {
        name: 'update_mix_content',
        arguments: {
          requestId: crypto.randomUUID(),
          slug: mix.slug,
          expectedRevision: 4,
          content: 'Blocked for readonly',
        },
      },
      f.readonly.tokens.access_token,
    )

    expect(await deniedRes.json()).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringContaining('access_denied') }] },
    })

    await Effect.runPromise(f.service.disconnect(f.userId, f.clientId))
    expect(
      (
        await rpc('tools/call', {
          name: 'get_mix_for_edit',
          arguments: { slug: mix.slug },
        })
      ).status,
    ).toBe(401)
  } finally {
    await http.dispose()
  }
}, 15_000)
