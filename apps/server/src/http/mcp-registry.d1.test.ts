import { McpScope } from '@gbfm/core/editorial-mcp'
import { eq } from 'drizzle-orm'
import { Context, Layer, Option, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { mcpOperations } from '@/db/mcp-operation.schema'
import { musicReminder } from '@/db/music-reminder.schema'
import { oauthConsent, oauthResource } from '@/db/oauth.schema'
import { playlistImportStatusesTable } from '@/db/playlist-import-status.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { releasesTable } from '@/db/release.schema'
import { showsTable } from '@/db/show.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { McpPermission } from '@/mcp/authorization'
import { ConfigService } from '@/services/config.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

import { EditorialMcpToolkit } from './editorial-mcp.routes'

const ToolList = Schema.Struct({
  result: Schema.Struct({
    tools: Schema.Array(Schema.Struct({ name: Schema.String })),
  }),
})

const requiredLifecycleTools = {
  list_draft_post_viewers: 'posts:read',
  add_draft_post_viewer: 'posts:read + drafts:write',
  revoke_draft_post_viewer: 'posts:read + drafts:write',
  list_creator_drafts: 'creator:read',
  update_creator_metadata: 'creator:write',
  unpublish_content: 'content:publish',
  delete_content: 'content:delete',
  update_music_reminder: 'reminders:write',
  unsubscribe_from_newsletter: 'newsletter:write',
  delete_playlist: 'playlists:write + playlists:delete',
  get_playlist_import_status: 'catalogue:write + catalogue:import',
  import_playlist_from_url: 'playlists:write + catalogue:write + catalogue:import + providers:read',
  sync_playlist_links: 'playlists:write + catalogue:write + catalogue:import + providers:read',
  delete_saved_mix: 'listening:read + listening:write + listening:delete',
  delete_collection: 'listening:read + listening:write + listening:delete',
  create_artist: 'catalogue:write',
  create_album: 'catalogue:write',
  create_track: 'catalogue:write',
  create_label: 'catalogue:write',
  reject_music_link: 'catalogue:write',
  remove_music_link: 'catalogue:write',
  preview_metadata_changes: 'catalogue:write',
  apply_metadata_changes: 'catalogue:write',
  prepare_mix_audio_upload: 'creator:write + assets:upload',
  create_draft_mix: 'creator:write + assets:upload',
  get_draft_mix: 'creator:read',
  update_mix_metadata: 'creator:read + creator:write',
  publish_mix: 'creator:write + content:publish',
  replace_mix_audio: 'creator:write + assets:upload',
  prepare_artwork_upload: 'creator:write + assets:upload',
  replace_mix_artwork: 'creator:write + assets:upload',
  create_show: 'creator:write',
  get_show_for_edit: 'creator:read',
  update_show_metadata: 'creator:read + creator:write',
  publish_show: 'creator:write + content:publish',
  replace_show_artwork: 'creator:write + assets:upload',
  create_release: 'creator:write',
  get_release_for_edit: 'creator:read',
  update_release_metadata: 'creator:read + creator:write',
  publish_release: 'creator:write + content:publish',
  unpublish_release: 'creator:write + content:publish',
  delete_release: 'creator:write + content:delete',
  prepare_release_artwork_upload: 'creator:write + assets:upload',
  replace_release_artwork: 'creator:write + assets:upload',
  get_music_entity_for_edit: 'catalogue:read + catalogue:delete',
  delete_artist: 'catalogue:read + catalogue:delete',
  delete_album: 'catalogue:read + catalogue:delete',
  delete_track: 'catalogue:read + catalogue:delete',
  delete_label: 'catalogue:read + catalogue:delete',
  set_published_editorial_tags: 'posts:read + creator:write',
  set_editorial_coauthors: 'posts:read + creator:write',
  set_micro_music: 'posts:read + micros:publish',
  list_managed_editorials: 'creator:read',
  list_managed_mixes: 'creator:read',
  list_managed_shows: 'creator:read',
  list_public_shows: 'content:read',
  list_public_audio: 'content:read',
  list_public_collections: 'content:read',
  get_public_release: 'content:read',
  list_public_djs: 'content:read',
  search_creators: 'creator:read',
  get_public_profile_details: 'content:read',
}

const resultErrorCode = (body: Schema.Json | null) => {
  const decoded = Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.Struct({
        isError: Schema.Boolean,
        content: Schema.Array(Schema.Struct({ text: Schema.String })),
      }),
    }),
  )(body)

  if (!decoded.result.isError) throw new Error('Expected tool error result')

  const text = decoded.result.content[0]?.text

  if (!text) throw new Error('Missing tool error content')

  return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({ code: Schema.String })))(
    text,
  ).code
}

const toolkitScopes = () => {
  const tools = new Map<string, string>()

  for (const tool of Object.values(EditorialMcpToolkit.tools)) {
    const permission = Context.getOption(tool.annotations, McpPermission)

    if (Option.isNone(permission)) throw new Error(`Missing MCP permission for ${tool.name}`)

    tools.set(tool.name, permission.value.scopes.join(' + '))
  }

  return tools
}

const parseGuideCatalogue = (guide: string) => {
  const marker = '## Registered tool catalogue'
  const start = guide.indexOf(marker)

  if (start === -1) throw new Error('Missing registered tool catalogue in guide')

  const bodyStart = start + marker.length
  const nextSection = guide.indexOf('\n## ', bodyStart)
  const section = guide.slice(bodyStart, nextSection === -1 ? undefined : nextSection)
  const tools = new Map<string, string>()

  for (const line of section.split('\n')) {
    const trimmed = line.trim()

    if (!trimmed.startsWith('- ')) continue
    const separator = trimmed.indexOf(': ')

    if (separator === -1) throw new Error(`Malformed guide catalogue line: ${trimmed}`)

    const name = trimmed.slice(2, separator)

    if (tools.has(name)) throw new Error(`Duplicate guide catalogue entry: ${name}`)

    tools.set(name, trimmed.slice(separator + 2))
  }

  return tools
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()

  const app = createTestWebHandler(
    fixture.database,
    undefined,
    undefined,
    undefined,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
  )

  const rpc = async (
    token: Redacted.Redacted,
    method: string,
    name = '',
    args: Schema.Json = {},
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
      text,
      body:
        text.length === 0
          ? null
          : Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text),
    }
  }

  const issue = async (
    client: Awaited<ReturnType<typeof fixture.register>>,
    actor: string,
    scope: string,
  ) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (await fixture.exchange(client, await fixture.authorize(client, actor, scope))).json(),
    ).access_token

  const listTools = async (token: Redacted.Redacted) => {
    const response = await rpc(token, 'tools/list')

    expect(response.status).toBe(200)

    return Schema.decodeUnknownSync(ToolList)(response.body).result.tools.map((tool) => tool.name)
  }

  const guide = async () => {
    const response = await app.handler(
      new Request(new URL('/mcp.txt', fixture.config.urls.frontend).href),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/plain')

    return response.text()
  }

  return {
    fixture,
    rpc,
    issue,
    listTools,
    guide,
    async [Symbol.asyncDispose]() {
      await app.dispose()
      await fixture[Symbol.asyncDispose]()
    },
  }
}

test('central admin all-scope discovery includes lifecycle and creator authoring tools and guide permissions match registration', async () => {
  await using h = await setup()
  const { fixture } = h
  const allScopes = [...McpScope.literals]

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(allScopes) })
  fixture.recreateAuth()
  const client = await fixture.register(allScopes.join(' '))
  const token = await h.issue(client, 'owner', allScopes.join(' '))
  const names = await h.listTools(token)
  const discovered = new Set(names)
  const expectedCatalogue = toolkitScopes()
  const guideCatalogue = parseGuideCatalogue(await h.guide())

  expect(discovered.size).toBe(names.length)
  expect(guideCatalogue.size).toBe(expectedCatalogue.size)

  for (const [name, scopes] of expectedCatalogue) expect(guideCatalogue.get(name)).toBe(scopes)

  for (const [name, scopes] of Object.entries(requiredLifecycleTools)) {
    expect(discovered.has(name)).toBe(true)
    expect(expectedCatalogue.get(name)).toBe(scopes)
    expect(guideCatalogue.get(name)).toBe(scopes)
  }

  for (const name of discovered) {
    const expected = expectedCatalogue.get(name)

    if (!expected) throw new Error(`Discovered unregistered tool: ${name}`)

    expect(guideCatalogue.get(name)).toBe(expected)
  }

  for (const name of ['check_music_link_health', 'discover_music_links', 'refresh_music_links']) {
    expect(discovered.has(name)).toBe(false)
    expect(expectedCatalogue.has(name)).toBe(false)
    expect(guideCatalogue.has(name)).toBe(false)
  }

  const guideText = await h.guide()
  const normalized = guideText.replace(/\s+/g, ' ')

  expect(normalized).toContain(
    "This catalogue is generated from this server's registered toolkits.",
  )
  expect(normalized).toContain(
    'Local registration does not prove deployment, resource-policy approval, granted scopes, consent or current tool discovery.',
  )
  expect(normalized).toContain(
    "Tool discovery filters this list using the connection's granted scopes.",
  )
  expect(normalized).toContain('Registration never expands a grant.')
  expect(normalized).toContain('returns applyAvailable=true')
  expect(normalized).toContain('apply_metadata_changes applies one supported')
  expect(normalized).toContain('set_editorial_coauthors: replace coauthors')
  expect(normalized).toContain('Self-removal and ownership transfer are not supported')
}, 30_000)

test('draft viewer tools are owner-scoped and old receipts cannot restore revoked access', async () => {
  await using h = await setup()
  const { fixture } = h
  const postId = 'draft-viewers-mcp-editorial'
  const scopes = 'posts:read drafts:write content:publish content:delete offline_access'
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })
  fixture.recreateAuth()
  const client = await fixture.register(scopes)
  const owner = await h.issue(client, 'owner', scopes)
  const viewer = await h.issue(client, 'other', scopes)
  const readOnly = await h.issue(client, 'owner', 'posts:read offline_access')
  await fixture.db.insert(postsTable).values({
    id: postId,
    slug: postId,
    title: 'Fixture editorial for sharing',
    content: 'A fixture body.',
    type: 'post',
    draft: true,
  })
  await fixture.db.insert(postCreators).values({ postId, creatorId: 'owner' })

  const call = (token: Redacted.Redacted, tool: string, input: Schema.Json) =>
    h.rpc(token, 'tools/call', tool, input)

  const result = (body: Schema.Json | null) => {
    const data = Schema.decodeUnknownSync(
      Schema.Struct({
        result: Schema.Struct({
          isError: Schema.optionalKey(Schema.Boolean),
          content: Schema.Array(Schema.Struct({ text: Schema.String })),
        }),
      }),
    )(body).result

    expect(data.isError ?? false).toBe(false)

    return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(data.content[0]?.text)
  }

  const list = 'list_draft_post_viewers'
  const add = 'add_draft_post_viewer'
  const revoke = 'revoke_draft_post_viewer'
  const input = { postId, viewerId: 'other', requestId: crypto.randomUUID() }
  const release = { ...input, requestId: crypto.randomUUID() }

  const readTools = await h.listTools(readOnly)
  expect(readTools).toContain(list)
  expect(readTools).not.toContain(add)
  expect(readTools).not.toContain(revoke)
  expect(resultErrorCode((await call(readOnly, add, input)).body)).toBe('access_denied')
  expect(result((await call(readOnly, list, { postId })).body)).toEqual({ viewers: [], next: null })
  expect((await call(owner, add, { ...input, requestId: 'not-a-uuid' })).text).toMatch(
    /requestId|invalid/i,
  )

  const applied = { postId, viewerId: 'other', granted: true }
  const initial = await Promise.all([call(owner, add, input), call(owner, add, input)])
  expect(initial.map(({ body }) => result(body))).toEqual([applied, applied])
  expect(result((await call(owner, list, { postId })).body)).toEqual({
    viewers: [{ id: 'other', name: 'other', username: null }],
    next: null,
  })
  expect(resultErrorCode((await call(owner, add, { ...input, viewerId: 'reader' })).body)).toBe(
    'conflict',
  )
  expect(resultErrorCode((await call(viewer, list, { postId })).body)).toBe('not_found')
  expect(resultErrorCode((await call(viewer, revoke, release)).body)).toBe('not_found')
  expect(resultErrorCode((await call(viewer, 'get_post', { postId })).body)).toBe('not_found')
  expect(resultErrorCode((await call(viewer, add, { ...input, viewerId: 'reader' })).body)).toBe(
    'not_found',
  )

  const post = Schema.decodeUnknownSync(
    Schema.Struct({ post: Schema.Struct({ version: Schema.String }) }),
  )(result((await call(owner, 'get_post', { postId })).body)).post

  const expectedVersion = post.version
  const requestId = crypto.randomUUID()

  for (const [tool, payload] of Object.entries({
    update_draft: { postId, expectedVersion, requestId, title: 'Unpermitted edit' },
    publish_editorial: { postId, expectedVersion, requestId },
    delete_content: { requestId, target: { kind: 'post', targetId: postId, expectedVersion } },
  })) {
    expect(resultErrorCode((await call(viewer, tool, payload)).body)).toMatch(
      /not_found|access_denied/,
    )
  }

  expect(result((await call(owner, revoke, release)).body)).toEqual({ ...applied, granted: false })
  expect(result((await call(owner, add, input)).body)).toEqual(applied)
  expect(result((await call(owner, list, { postId })).body)).toEqual({ viewers: [], next: null })
  expect(
    await fixture.db.select().from(postCreators).where(eq(postCreators.postId, postId)),
  ).toEqual([{ postId, creatorId: 'owner' }])
}, 30_000)

test('read-only listener discovery excludes writes and guide says registration does not expand grants', async () => {
  await using h = await setup()
  const { fixture } = h

  const listenerScopes = [
    'catalogue:read',
    'content:read',
    'providers:read',
    'listening:read',
    'favorites:read',
    'subscriptions:read',
    'reminders:read',
  ]

  const scopeString = [...listenerScopes, 'offline_access'].join(' ')

  await fixture.db
    .update(oauthResource)
    .set({ allowedScopes: JSON.stringify([...McpScope.literals]) })
  fixture.recreateAuth()
  const client = await fixture.register(scopeString)
  const token = await h.issue(client, 'reader', scopeString)
  const names = await h.listTools(token)
  const discovered = new Set(names)
  const expectedCatalogue = toolkitScopes()

  for (const name of [
    'list_music_reminders',
    'list_favorites',
    'list_published_posts',
    'list_playlists',
    'list_public_shows',
    'list_public_audio',
    'list_public_collections',
    'get_public_release',
    'list_public_djs',
    'get_public_profile_details',
  ])
    expect(discovered.has(name)).toBe(true)

  for (const name of names) {
    const scopes = expectedCatalogue.get(name)

    if (!scopes) throw new Error(`Discovered unregistered tool: ${name}`)

    expect(scopes.split(' + ').every((scope) => listenerScopes.includes(scope))).toBe(true)
  }

  for (const name of [
    'update_creator_metadata',
    'unpublish_content',
    'delete_content',
    'update_music_reminder',
    'unsubscribe_from_newsletter',
    'delete_playlist',
    'get_playlist_import_status',
    'create_music_reminder',
    'reschedule_music_reminder',
    'cancel_music_reminder',
    'prepare_mix_audio_upload',
    'create_draft_mix',
    'get_draft_mix',
    'update_mix_metadata',
    'publish_mix',
    'replace_mix_audio',
    'prepare_artwork_upload',
    'replace_mix_artwork',
    'create_show',
    'get_show_for_edit',
    'update_show_metadata',
    'publish_show',
    'replace_show_artwork',
    'create_release',
    'get_release_for_edit',
    'update_release_metadata',
    'publish_release',
    'unpublish_release',
    'delete_release',
    'prepare_release_artwork_upload',
    'replace_release_artwork',
    'set_published_editorial_tags',
    'set_editorial_coauthors',
    'set_micro_music',
    'get_music_entity_for_edit',
    'delete_artist',
    'delete_album',
    'delete_track',
    'delete_label',
    'list_managed_editorials',
    'list_managed_mixes',
    'list_managed_shows',
    'search_creators',
  ])
    expect(discovered.has(name)).toBe(false)

  const guideText = await h.guide()
  const normalized = guideText.replace(/\s+/g, ' ')
  const guideCatalogue = parseGuideCatalogue(guideText)

  expect(guideCatalogue.get('update_music_reminder')).toBe('reminders:write')
  expect(guideCatalogue.get('unsubscribe_from_newsletter')).toBe('newsletter:write')
  expect(guideCatalogue.get('delete_playlist')).toBe('playlists:write + playlists:delete')
  expect(normalized).toContain(
    'Local registration does not prove deployment, resource-policy approval, granted scopes, consent or current tool discovery.',
  )
  expect(normalized).toContain(
    "Tool discovery filters this list using the connection's granted scopes.",
  )
  expect(normalized).toContain('Registration never expands a grant.')

  const sentinel = 'private-listener-sentinel'

  const denied = await h.rpc(token, 'tools/call', 'update_music_reminder', {
    requestId: crypto.randomUUID(),
    reminderId: crypto.randomUUID(),
    expectedRevision: 1,
    notes: sentinel,
  })

  expect(denied.status).toBe(200)
  expect(denied.body).toMatchObject({
    result: {
      isError: true,
      content: [{ text: expect.stringContaining('access_denied') }],
    },
  })
  expect(JSON.stringify(denied.body)).not.toContain(sentinel)
  expect(await fixture.db.$count(musicReminder)).toBe(0)
}, 30_000)

test('creator and release authoring discovery follows exact scope combinations and denies unconsented calls', async () => {
  await using h = await setup()
  const { fixture } = h
  const allScopes = [...McpScope.literals]

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(allScopes) })
  fixture.recreateAuth()

  const client = await fixture.register(
    'creator:read creator:write assets:upload content:publish content:delete offline_access',
  )

  const readOnly = await h.issue(client, 'owner', 'creator:read offline_access')
  const writeOnly = await h.issue(client, 'owner', 'creator:write offline_access')
  const media = await h.issue(client, 'owner', 'creator:write assets:upload offline_access')

  const complete = await h.issue(
    client,
    'owner',
    'creator:read creator:write assets:upload content:publish offline_access',
  )

  const allRelease = await h.issue(
    client,
    'owner',
    'creator:read creator:write assets:upload content:publish content:delete offline_access',
  )

  const readOnlyTools = new Set(await h.listTools(readOnly))

  expect(readOnlyTools.has('get_show_for_edit')).toBe(true)
  expect(readOnlyTools.has('get_release_for_edit')).toBe(true)
  expect(readOnlyTools.has('get_draft_mix')).toBe(true)

  for (const name of [
    'create_show',
    'update_show_metadata',
    'publish_show',
    'replace_show_artwork',
    'update_mix_metadata',
    'publish_mix',
    'replace_mix_audio',
    'prepare_mix_audio_upload',
    'create_draft_mix',
    'prepare_artwork_upload',
    'replace_mix_artwork',
    'update_creator_metadata',
    'create_release',
    'update_release_metadata',
    'publish_release',
    'unpublish_release',
    'delete_release',
    'prepare_release_artwork_upload',
    'replace_release_artwork',
  ])
    expect(readOnlyTools.has(name)).toBe(false)

  const writeOnlyTools = new Set(await h.listTools(writeOnly))

  expect(writeOnlyTools.has('create_show')).toBe(true)
  expect(writeOnlyTools.has('create_release')).toBe(true)
  expect(writeOnlyTools.has('get_show_for_edit')).toBe(false)
  expect(writeOnlyTools.has('get_release_for_edit')).toBe(false)
  expect(writeOnlyTools.has('update_show_metadata')).toBe(false)
  expect(writeOnlyTools.has('update_release_metadata')).toBe(false)
  expect(writeOnlyTools.has('update_mix_metadata')).toBe(false)
  expect(writeOnlyTools.has('publish_show')).toBe(false)
  expect(writeOnlyTools.has('publish_release')).toBe(false)
  expect(writeOnlyTools.has('unpublish_release')).toBe(false)
  expect(writeOnlyTools.has('delete_release')).toBe(false)
  expect(writeOnlyTools.has('prepare_artwork_upload')).toBe(false)
  expect(writeOnlyTools.has('prepare_release_artwork_upload')).toBe(false)
  expect(writeOnlyTools.has('replace_release_artwork')).toBe(false)

  const mediaTools = new Set(await h.listTools(media))

  expect(mediaTools.has('prepare_artwork_upload')).toBe(true)
  expect(mediaTools.has('replace_mix_audio')).toBe(true)
  expect(mediaTools.has('replace_mix_artwork')).toBe(true)
  expect(mediaTools.has('replace_show_artwork')).toBe(true)
  expect(mediaTools.has('create_release')).toBe(true)
  expect(mediaTools.has('prepare_release_artwork_upload')).toBe(true)
  expect(mediaTools.has('replace_release_artwork')).toBe(true)
  expect(mediaTools.has('get_release_for_edit')).toBe(false)
  expect(mediaTools.has('update_release_metadata')).toBe(false)
  expect(mediaTools.has('publish_release')).toBe(false)
  expect(mediaTools.has('unpublish_release')).toBe(false)
  expect(mediaTools.has('delete_release')).toBe(false)
  expect(mediaTools.has('publish_mix')).toBe(false)
  expect(mediaTools.has('update_show_metadata')).toBe(false)

  const completeTools = new Set(await h.listTools(complete))

  for (const name of [
    'prepare_mix_audio_upload',
    'create_draft_mix',
    'get_draft_mix',
    'update_mix_metadata',
    'publish_mix',
    'replace_mix_audio',
    'prepare_artwork_upload',
    'replace_mix_artwork',
    'create_show',
    'get_show_for_edit',
    'update_show_metadata',
    'publish_show',
    'replace_show_artwork',
    'create_release',
    'get_release_for_edit',
    'update_release_metadata',
    'publish_release',
    'unpublish_release',
    'prepare_release_artwork_upload',
    'replace_release_artwork',
  ])
    expect(completeTools.has(name)).toBe(true)
  expect(completeTools.has('delete_release')).toBe(false)

  const allReleaseTools = new Set(await h.listTools(allRelease))

  for (const name of [
    'create_release',
    'get_release_for_edit',
    'update_release_metadata',
    'publish_release',
    'unpublish_release',
    'delete_release',
    'prepare_release_artwork_upload',
    'replace_release_artwork',
  ])
    expect(allReleaseTools.has(name)).toBe(true)

  const sentinel = 'private-creator-sentinel'

  const deniedCreate = await h.rpc(readOnly, 'tools/call', 'create_show', {
    requestId: crypto.randomUUID(),
    title: sentinel,
    content: 'Denied show',
  })

  expect(deniedCreate.status).toBe(200)
  expect(resultErrorCode(deniedCreate.body)).toBe('access_denied')
  expect(JSON.stringify(deniedCreate.body)).not.toContain(sentinel)
  expect(await fixture.db.$count(showsTable)).toBe(0)

  const deniedUpdate = await h.rpc(writeOnly, 'tools/call', 'update_show_metadata', {
    requestId: crypto.randomUUID(),
    target: { id: crypto.randomUUID() },
    expectedRevision: 0,
    title: sentinel,
  })

  expect(deniedUpdate.status).toBe(200)
  expect(resultErrorCode(deniedUpdate.body)).toBe('access_denied')
  expect(JSON.stringify(deniedUpdate.body)).not.toContain(sentinel)
  expect(await fixture.db.$count(showsTable)).toBe(0)

  const deniedReleaseCreate = await h.rpc(readOnly, 'tools/call', 'create_release', {
    requestId: crypto.randomUUID(),
    title: sentinel,
    content: 'Denied release',
    labelId: crypto.randomUUID(),
    releaseDate: '2027-01-01T00:00:00.000Z',
  })

  const deniedReleaseArtwork = await h.rpc(
    readOnly,
    'tools/call',
    'prepare_release_artwork_upload',
    {
      requestId: crypto.randomUUID(),
      fileName: 'denied.png',
      contentType: 'image/png',
      fileSize: 1,
      contentMd5: 'AAAAAAAAAAAAAAAAAAAAAA==',
    },
  )

  const deniedReleaseDelete = await h.rpc(readOnly, 'tools/call', 'delete_release', {
    requestId: crypto.randomUUID(),
    target: { id: crypto.randomUUID() },
    expectedRevision: 0,
  })

  for (const denied of [deniedReleaseCreate, deniedReleaseArtwork, deniedReleaseDelete]) {
    expect(denied.status).toBe(200)
    expect(resultErrorCode(denied.body)).toBe('access_denied')
    expect(JSON.stringify(denied.body)).not.toContain(sentinel)
  }

  expect(await fixture.db.$count(releasesTable)).toBe(0)
  expect(await fixture.db.$count(uploadAssetsTable)).toBe(0)
}, 30_000)

test('editorial metadata, browse, people and catalogue-delete discovery requires exact AND scopes', async () => {
  await using h = await setup()
  const { fixture } = h
  const allScopes = [...McpScope.literals]

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(allScopes) })
  fixture.recreateAuth()
  const client = await fixture.register(allScopes.join(' '))

  const toolsFor = async (scope: string) =>
    new Set(await h.listTools(await h.issue(client, 'owner', scope)))

  const tagsOnly = await toolsFor('posts:read creator:write offline_access')

  expect(tagsOnly.has('set_published_editorial_tags')).toBe(true)
  expect(tagsOnly.has('set_micro_music')).toBe(false)
  expect(tagsOnly.has('set_editorial_coauthors')).toBe(true)

  const microOnly = await toolsFor('posts:read micros:publish offline_access')

  expect(microOnly.has('set_micro_music')).toBe(true)
  expect(microOnly.has('set_published_editorial_tags')).toBe(false)
  expect(microOnly.has('set_editorial_coauthors')).toBe(false)

  const metadata = await toolsFor('posts:read creator:write micros:publish offline_access')

  expect(metadata.has('set_published_editorial_tags')).toBe(true)
  expect(metadata.has('set_micro_music')).toBe(true)
  expect(metadata.has('set_editorial_coauthors')).toBe(true)

  const publicReads = await toolsFor('content:read offline_access')

  for (const name of [
    'list_public_shows',
    'list_public_audio',
    'list_public_collections',
    'get_public_release',
    'list_public_djs',
    'get_public_profile_details',
  ])
    expect(publicReads.has(name)).toBe(true)

  for (const name of [
    'list_managed_editorials',
    'list_managed_mixes',
    'list_managed_shows',
    'search_creators',
  ])
    expect(publicReads.has(name)).toBe(false)

  const creatorReads = await toolsFor('creator:read offline_access')

  for (const name of [
    'list_managed_editorials',
    'list_managed_mixes',
    'list_managed_shows',
    'search_creators',
  ])
    expect(creatorReads.has(name)).toBe(true)

  for (const name of [
    'list_public_shows',
    'list_public_audio',
    'list_public_collections',
    'get_public_release',
    'list_public_djs',
    'get_public_profile_details',
  ])
    expect(creatorReads.has(name)).toBe(false)

  const catalogueDeleteTools = [
    'get_music_entity_for_edit',
    'delete_artist',
    'delete_album',
    'delete_track',
    'delete_label',
  ]

  const catalogueRead = await toolsFor('catalogue:read offline_access')
  const catalogueDelete = await toolsFor('catalogue:delete offline_access')

  for (const name of catalogueDeleteTools) {
    expect(catalogueRead.has(name)).toBe(false)
    expect(catalogueDelete.has(name)).toBe(false)
  }

  const catalogueAdmin = await toolsFor('catalogue:read catalogue:delete offline_access')

  for (const name of catalogueDeleteTools) expect(catalogueAdmin.has(name)).toBe(true)

  const catalogueWrite = await toolsFor('catalogue:write offline_access')

  expect(catalogueWrite.has('preview_metadata_changes')).toBe(true)
  expect(catalogueWrite.has('apply_metadata_changes')).toBe(true)
  expect(catalogueRead.has('preview_metadata_changes')).toBe(false)
  expect(catalogueRead.has('apply_metadata_changes')).toBe(false)
}, 30_000)

test('provider playlist commands require the exact four-scope AND and live admin, denying partial or downgraded callers before receipts', async () => {
  await using h = await setup()
  const { fixture } = h
  const allScopes = [...McpScope.literals]
  const providerTools = ['import_playlist_from_url', 'sync_playlist_links'] as const

  const providerScopes = [
    'playlists:write',
    'catalogue:write',
    'catalogue:import',
    'providers:read',
  ] as const

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(allScopes) })
  fixture.recreateAuth()
  const client = await fixture.register(allScopes.join(' '))
  const full = await h.issue(client, 'owner', [...providerScopes, 'offline_access'].join(' '))
  const fullTools = await h.listTools(full)
  const guide = await h.guide()
  const guideCatalogue = parseGuideCatalogue(guide)

  for (const name of providerTools) {
    expect(fullTools).toContain(name)
    expect(guideCatalogue.get(name)).toBe(providerScopes.join(' + '))
  }

  expect(guide).toContain(
    'import_playlist_from_url and sync_playlist_links are registered provider workflows.',
  )
  expect(guide).toContain('Acceptance is not completion.')
  expect(guide).toContain('it preserves membership, order and positions.')
  expect(guide).not.toContain('Provider playlist import and sync are not registered.')
  expect(guide).not.toContain('playlist imports are not\nenabled.')

  const importInput = {
    operation: 'import_playlist_from_url',
    requestId: crypto.randomUUID(),
    url: 'https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M',
  }

  const syncInput = {
    operation: 'sync_playlist_links',
    requestId: crypto.randomUUID(),
    playlistId: 'private-provider-playlist-sentinel',
    expectedRevision: 0,
  }

  for (const missing of providerScopes) {
    const partialScopes = providerScopes.filter((scope) => scope !== missing)
    const token = await h.issue(client, 'owner', [...partialScopes, 'offline_access'].join(' '))
    const tools = await h.listTools(token)

    for (const name of providerTools) expect(tools).not.toContain(name)

    for (const [name, input] of [
      ['import_playlist_from_url', importInput],
      ['sync_playlist_links', syncInput],
    ] as const) {
      const denied = await h.rpc(token, 'tools/call', name, input)

      expect(denied.status).toBe(200)
      expect(resultErrorCode(denied.body)).toBe('access_denied')
      expect(JSON.stringify(denied.body)).not.toContain('private-provider-playlist-sentinel')
    }
  }

  expect(await fixture.db.select().from(mcpOperations)).toEqual([])
  expect(await fixture.db.select().from(playlistImportStatusesTable)).toEqual([])

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))
  const downgraded = await h.issue(client, 'other', [...providerScopes, 'offline_access'].join(' '))
  await fixture.db.update(user).set({ role: 'creator' }).where(eq(user.id, 'other'))

  for (const [name, input] of [
    ['import_playlist_from_url', importInput],
    ['sync_playlist_links', syncInput],
  ] as const) {
    const denied = await h.rpc(downgraded, 'tools/call', name, input)

    expect(denied.status).toBe(401)
    expect(denied.text).toBe('')
  }

  expect(await fixture.db.select().from(mcpOperations)).toEqual([])
  expect(await fixture.db.select().from(playlistImportStatusesTable)).toEqual([])
}, 30_000)

test('deletion scopes are separate from existing write and publish grants', async () => {
  await using h = await setup()
  const { fixture } = h
  const allScopes = [...McpScope.literals]

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db
    .update(oauthResource)
    .set({ allowedScopes: JSON.stringify(allScopes), policyVersion: 6 })
  fixture.recreateAuth()
  const client = await fixture.register(allScopes.join(' '))

  const playlistPublisher = await h.issue(
    client,
    'owner',
    'playlists:write playlists:publish offline_access',
  )

  const playlistDeleter = await h.issue(
    client,
    'owner',
    'playlists:write playlists:delete offline_access',
  )

  const listeningPublisher = await h.issue(
    client,
    'reader',
    'listening:read listening:write listening:publish offline_access',
  )

  const listeningDeleter = await h.issue(
    client,
    'reader',
    'listening:read listening:write listening:delete offline_access',
  )

  const playlistPublisherTools = await h.listTools(playlistPublisher)
  const playlistDeleterTools = await h.listTools(playlistDeleter)

  expect(playlistPublisherTools).not.toContain('delete_playlist')
  expect(playlistDeleterTools).toContain('delete_playlist')
  expect(playlistDeleterTools).not.toContain('publish_playlist')
  expect(playlistDeleterTools).not.toContain('unpublish_playlist')

  const playlistDeleteInput = {
    operation: 'delete_playlist',
    playlistId: 'private-playlist-delete-sentinel',
    expectedRevision: 1,
    requestId: crypto.randomUUID(),
  }

  const deniedPlaylistDelete = await h.rpc(
    playlistPublisher,
    'tools/call',
    'delete_playlist',
    playlistDeleteInput,
  )

  expect(deniedPlaylistDelete.status).toBe(200)
  expect(resultErrorCode(deniedPlaylistDelete.body)).toBe('access_denied')
  expect(JSON.stringify(deniedPlaylistDelete.body)).not.toContain(playlistDeleteInput.playlistId)

  const allowedPlaylistDelete = await h.rpc(
    playlistDeleter,
    'tools/call',
    'delete_playlist',
    playlistDeleteInput,
  )

  expect(allowedPlaylistDelete.status).toBe(200)
  expect(resultErrorCode(allowedPlaylistDelete.body)).toBe('not_found')
  expect(JSON.stringify(allowedPlaylistDelete.body)).not.toContain(playlistDeleteInput.playlistId)

  const listeningPublisherTools = await h.listTools(listeningPublisher)
  const listeningDeleterTools = await h.listTools(listeningDeleter)

  expect(listeningPublisherTools).not.toContain('delete_saved_mix')
  expect(listeningPublisherTools).not.toContain('delete_collection')
  expect(listeningDeleterTools).toContain('delete_saved_mix')
  expect(listeningDeleterTools).toContain('delete_collection')
  expect(listeningDeleterTools).not.toContain('set_listening_published')
  expect(listeningDeleterTools).not.toContain('set_collection_published')

  const mixDeleteInput = {
    requestId: crypto.randomUUID(),
    mixId: 'private-listening-delete-sentinel',
    expectedVersion: 'revision:1',
  }

  const deniedMixDelete = await h.rpc(
    listeningPublisher,
    'tools/call',
    'delete_saved_mix',
    mixDeleteInput,
  )

  expect(deniedMixDelete.status).toBe(200)
  expect(resultErrorCode(deniedMixDelete.body)).toBe('access_denied')
  expect(JSON.stringify(deniedMixDelete.body)).not.toContain(mixDeleteInput.mixId)

  const allowedMixDelete = await h.rpc(
    listeningDeleter,
    'tools/call',
    'delete_saved_mix',
    mixDeleteInput,
  )

  expect(allowedMixDelete.status).toBe(200)
  expect(resultErrorCode(allowedMixDelete.body)).toBe('not_found')
  expect(JSON.stringify(allowedMixDelete.body)).not.toContain(mixDeleteInput.mixId)

  const guideCatalogue = parseGuideCatalogue(await h.guide())

  expect(guideCatalogue.get('delete_playlist')).toBe('playlists:write + playlists:delete')
  expect(guideCatalogue.get('delete_saved_mix')).toBe(
    'listening:read + listening:write + listening:delete',
  )
  expect(guideCatalogue.get('delete_collection')).toBe(
    'listening:read + listening:write + listening:delete',
  )
}, 30_000)

test('policy-disabled and omitted scopes deny authorization and live calls without leaking tools', async () => {
  await using h = await setup()
  const { fixture } = h
  const allScopes = [...McpScope.literals]

  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(allScopes) })
  fixture.recreateAuth()
  const omittedClient = await fixture.register('newsletter:write offline_access')
  await fixture.db.update(oauthResource).set({
    allowedScopes: JSON.stringify(allScopes.filter((scope) => scope !== 'newsletter:write')),
    policyVersion: 2,
  })
  fixture.recreateAuth()
  const consentBefore = await fixture.db.$count(oauthConsent)

  const denied = await fixture.request(
    `/oauth2/authorize?${fixture.authorizationQuery(omittedClient, 'newsletter:write offline_access')}`,
    undefined,
    'owner',
  )

  expect(denied.status).toBe(400)

  const deniedBody = Schema.decodeUnknownSync(
    Schema.Struct({ error: Schema.String, error_description: Schema.String }),
  )(await denied.json())

  expect(deniedBody.error).toBe('invalid_scope')
  expect(deniedBody.error_description).toContain('not enabled')
  expect(await fixture.db.$count(oauthConsent)).toBe(consentBefore)

  await fixture.db
    .update(oauthResource)
    .set({ allowedScopes: JSON.stringify(allScopes), policyVersion: 3 })
  fixture.recreateAuth()
  const allClient = await fixture.register(allScopes.join(' '))
  const token = await h.issue(allClient, 'owner', allScopes.join(' '))

  expect(await h.listTools(token)).toContain('delete_content')

  await fixture.db.update(oauthResource).set({
    allowedScopes: JSON.stringify(allScopes.filter((scope) => scope !== 'content:delete')),
    policyVersion: 4,
  })
  fixture.recreateAuth()
  const omittedCall = await h.rpc(token, 'tools/list')

  expect(omittedCall.status).toBe(401)
  expect(omittedCall.text).not.toContain('delete_content')
  expect(omittedCall.text).not.toContain('owner@example.com')

  await fixture.db
    .update(oauthResource)
    .set({ disabled: true, allowedScopes: JSON.stringify(allScopes), policyVersion: 5 })
  fixture.recreateAuth()
  const disabledCall = await h.rpc(token, 'tools/list')

  expect(disabledCall.status).toBe(401)
  expect(disabledCall.text).not.toContain('delete_content')
  expect(disabledCall.text).not.toContain('owner@example.com')
}, 30_000)
