import { createHash } from 'node:crypto'

import { and, eq } from 'drizzle-orm'
import { Schema } from 'effect'
import { expect, test } from 'vitest'

import { audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import { editorialOperations } from '@/db/editorial-operation.schema'
import { mcpOperations } from '@/db/mcp-operation.schema'
import { musicAlbumsTable, musicLabelsTable, musicTracksTable } from '@/db/music-entity.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { releasesTable } from '@/db/release.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { entityLabelsTable } from '@/db/tags.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import {
  DeleteCatalogueEntityResult,
  GetCatalogueEntityForEditResult,
} from '@/mcp/catalogue-delete/contracts'
import { GetPostResult } from '@/mcp/contracts'
import { PreparedArtworkUpload, ShowForEditResult } from '@/mcp/creator/authoring-contracts'
import { EditorialAuthoringResult } from '@/mcp/editorial-authoring/contracts'
import { PreparedMixAudio } from '@/mcp/mix-upload/contracts'
import { MusicEditApplyResult } from '@/mcp/music-edit/apply'
import { PreviewMetadataResult } from '@/mcp/music-edit/preview'
import { createMcpOperationStore } from '@/mcp/operations/store'
import {
  PreparedReleaseArtworkUpload,
  ReleaseCommandResult,
  ReleaseForEditResult,
} from '@/mcp/release-edit/contracts'
import { publishingFixture } from '@/test/mcp-publishing'

const listing = Schema.decodeUnknownSync(
  Schema.Struct({
    result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
  }),
)

const preparedArtwork = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedArtworkUpload }) }),
)

const preparedAudio = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedMixAudio }) }),
)

const showForEdit = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: ShowForEditResult }) }),
)

const preparedReleaseArtwork = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: PreparedReleaseArtworkUpload }) }),
)

const releaseResult = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: ReleaseCommandResult }) }),
)

const releaseForEdit = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: ReleaseForEditResult }) }),
)

const catalogueEntityForEdit = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: GetCatalogueEntityForEditResult }) }),
)

const catalogueDeletion = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: DeleteCatalogueEntityResult }) }),
)

const previewMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: PreviewMetadataResult }) }),
)

const applyMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: MusicEditApplyResult }) }),
)

const getPost = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: GetPostResult }) }),
)

const editorialAuthoring = Schema.decodeUnknownSync(
  Schema.Struct({ result: Schema.Struct({ structuredContent: EditorialAuthoringResult }) }),
)

const toolErrorText = (body: Schema.Json) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      result: Schema.Struct({
        isError: Schema.Literal(true),
        content: Schema.Array(Schema.Struct({ text: Schema.String })),
      }),
    }),
  )(body).result.content[0]?.text ?? ''

const md5 = (value: string) => createHash('md5').update(value).digest('base64')

const error = (code: string) => ({
  result: { isError: true, content: [{ text: expect.stringContaining(code) }] },
})

test('production registry exposes consented publishing tools without withheld or unconsented capabilities', async () => {
  await using h = await publishingFixture()

  const publishedScopes = listing(await (await h.rpc('tools/list', {})).json()).result.tools.map(
    (tool) => tool.name,
  )

  expect(publishedScopes).toEqual(
    expect.arrayContaining([
      'create_micro_post',
      'update_micro_post',
      'reply_to_micro_post',
      'quote_micro_post',
      'publish_editorial',
      'unpublish_content',
      'set_micro_music',
    ]),
  )

  for (const name of [
    'preview_metadata_changes',
    'apply_metadata_changes',
    'set_editorial_coauthors',
    'import_playlist_from_url',
    'sync_playlist_links',
  ])
    expect(publishedScopes).not.toContain(name)

  for (const name of [
    'delete_content',
    'update_creator_metadata',
    'list_creator_drafts',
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
    'check_music_link_health',
    'discover_music_links',
    'refresh_music_links',
    'get_music_entity_for_edit',
    'delete_artist',
    'delete_album',
    'delete_track',
    'delete_label',
  ])
    expect(publishedScopes).not.toContain(name)

  const oldScopes = listing(
    await (await h.rpc('tools/list', {}, h.reader.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(oldScopes).not.toContain('create_micro_post')
  expect(oldScopes).not.toContain('update_micro_post')
  expect(oldScopes).not.toContain('quote_micro_post')
  expect(oldScopes).not.toContain('publish_editorial')
  expect(oldScopes).not.toContain('unpublish_content')
  expect(
    (
      await h.call(
        'create_micro_post',
        { requestId: crypto.randomUUID(), content: 'Denied' },
        h.reader.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(await h.db.select().from(postsTable)).toEqual([])
}, 30_000)

test('production composed registry previews, applies, reads back, replays and fences stale, changed and unauthorized metadata edits', async () => {
  await using h = await publishingFixture(
    'posts:read drafts:write catalogue:read catalogue:write offline_access',
    { admin: true },
  )

  const admin = await h.tokens('catalogue:read catalogue:write offline_access')
  const readOnly = await h.tokens('catalogue:read offline_access')

  await h.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))
  const nonAdmin = await h.tokens('catalogue:read catalogue:write offline_access', 'other')
  await h.db.update(user).set({ role: 'creator' }).where(eq(user.id, 'other'))

  const suffix = crypto.randomUUID()
  const albumId = `apply-album-${suffix}`
  const trackId = `apply-track-${suffix}`

  await h.db.insert(musicAlbumsTable).values({
    id: albumId,
    title: 'Before Album',
    slug: `apply-album-${suffix}`,
    albumType: 'LP',
    artistNames: [],
  })
  await h.db.insert(musicTracksTable).values({
    id: trackId,
    title: 'Before Track',
    slug: `apply-track-${suffix}`,
    artistNames: [],
  })

  const change = { operation: 'set_track_album', entityId: trackId, albumId } as const

  const adminTools = listing(
    await (await h.rpc('tools/list', {}, admin.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(adminTools).toEqual(
    expect.arrayContaining(['preview_metadata_changes', 'apply_metadata_changes']),
  )

  const readOnlyTools = listing(
    await (await h.rpc('tools/list', {}, readOnly.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(readOnlyTools).not.toContain('preview_metadata_changes')
  expect(readOnlyTools).not.toContain('apply_metadata_changes')

  const preview = previewMetadata(
    (await h.call('preview_metadata_changes', { change }, admin.access_token)).body,
  ).result.structuredContent

  expect(preview).toMatchObject({
    status: 'preview_only',
    operation: 'set_track_album',
    entityId: trackId,
    field: 'albumId',
    before: null,
    after: albumId,
    changed: true,
    expectedRevision: 0,
    references: [{ entityType: 'album', entityId: albumId, expectedRevision: 0 }],
    applyAvailable: true,
  })

  expect(
    await h.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId)),
  ).toMatchObject([{ albumId: null, revision: 0, lastOperationId: null }])

  expect(
    (await h.call('preview_metadata_changes', { change }, readOnly.access_token)).body,
  ).toMatchObject(error('access_denied'))

  const command = {
    requestId: crypto.randomUUID(),
    expectedRevision: preview.expectedRevision,
    references: preview.references,
    change,
  }

  const deniedNonAdmin = await h.call('apply_metadata_changes', command, nonAdmin.access_token)

  expect(deniedNonAdmin.status).toBe(401)
  expect(deniedNonAdmin.body).toBeNull()
  expect(
    (await h.call('apply_metadata_changes', command, readOnly.access_token)).body,
  ).toMatchObject(error('access_denied'))
  expect(
    await h.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId)),
  ).toMatchObject([{ albumId: null, revision: 0, lastOperationId: null }])

  const applied = applyMetadata(
    (await h.call('apply_metadata_changes', command, admin.access_token)).body,
  ).result.structuredContent.result

  expect(applied).toMatchObject({
    status: 'applied',
    outcome: {
      result: {
        operation: 'set_track_album',
        entityType: 'track',
        entityId: trackId,
        field: 'albumId',
        after: albumId,
        changed: true,
      },
      revision: { entityType: 'track', entityId: trackId, revision: 1 },
    },
  })

  if (!('status' in applied) || applied.status !== 'applied')
    throw new Error('Expected applied metadata edit')

  expect(
    await h.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId)),
  ).toMatchObject([{ albumId, revision: 1 }])

  const readback = previewMetadata(
    (await h.call('preview_metadata_changes', { change }, admin.access_token)).body,
  ).result.structuredContent

  expect(readback).toMatchObject({
    status: 'preview_only',
    operation: 'set_track_album',
    entityId: trackId,
    field: 'albumId',
    before: albumId,
    after: albumId,
    changed: false,
    expectedRevision: 1,
    references: [{ entityType: 'album', entityId: albumId, expectedRevision: 0 }],
    applyAvailable: true,
  })

  const replayed = applyMetadata(
    (await h.call('apply_metadata_changes', command, admin.access_token)).body,
  ).result.structuredContent.result

  expect(replayed).toEqual({ ...applied, status: 'replayed' })
  expect(
    await h.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId)),
  ).toMatchObject([{ albumId, revision: 1 }])

  const stale = applyMetadata(
    (
      await h.call(
        'apply_metadata_changes',
        { ...command, requestId: crypto.randomUUID(), expectedRevision: 0 },
        admin.access_token,
      )
    ).body,
  ).result.structuredContent.result

  expect(stale).toEqual({ status: 'conflict' })

  const changedIntent = applyMetadata(
    (
      await h.call(
        'apply_metadata_changes',
        {
          ...command,
          expectedRevision: 1,
          change: { operation: 'set_track_album', entityId: trackId, albumId: null },
          references: [],
        },
        admin.access_token,
      )
    ).body,
  ).result.structuredContent.result

  expect(changedIntent).toEqual({ status: 'conflict' })

  const wrongReference = applyMetadata(
    (
      await h.call(
        'apply_metadata_changes',
        {
          ...command,
          requestId: crypto.randomUUID(),
          expectedRevision: 1,
          references: [{ ...preview.references[0], expectedRevision: 1 }],
        },
        admin.access_token,
      )
    ).body,
  ).result.structuredContent.result

  expect(wrongReference).toEqual({ status: 'conflict' })
  expect(
    await h.db.select().from(musicTracksTable).where(eq(musicTracksTable.id, trackId)),
  ).toMatchObject([{ albumId, revision: 1 }])
}, 45_000)

test('production composed registry edits coauthors, rejects self-removal without writes, replays others and denies missing scope', async () => {
  await using h = await publishingFixture('posts:read drafts:write creator:write offline_access')

  const owner = await h.tokens('posts:read creator:write offline_access')
  const readOnly = await h.tokens('posts:read offline_access')
  const suffix = crypto.randomUUID()
  const postId = crypto.randomUUID()
  const now = new Date()

  await h.db.insert(postsTable).values({
    id: postId,
    slug: `coauthor-${suffix}`,
    type: 'post',
    title: 'Coauthor Post',
    content: 'Coauthor body sentinel',
    draft: false,
    createdAt: now,
    updatedAt: now,
  })
  await h.db.insert(postCreators).values({ postId, creatorId: 'owner' })

  const ownerTools = listing(
    await (await h.rpc('tools/list', {}, owner.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(ownerTools).toContain('set_editorial_coauthors')
  expect(ownerTools).toContain('set_published_editorial_tags')

  const readOnlyTools = listing(
    await (await h.rpc('tools/list', {}, readOnly.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(readOnlyTools).not.toContain('set_editorial_coauthors')
  expect(readOnlyTools).not.toContain('set_published_editorial_tags')

  const readPost = async () =>
    getPost((await h.call('get_post', { postId }, owner.access_token)).body).result
      .structuredContent.post

  const initial = await readPost()
  const [beforePost] = await h.db.select().from(postsTable).where(eq(postsTable.id, postId))

  if (!beforePost) throw new Error('Missing seeded editorial post')

  const selfRemoval = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initial.version,
    creatorIds: ['other'],
  }

  for (const attempt of [selfRemoval, selfRemoval]) {
    const rejected = await h.call('set_editorial_coauthors', attempt, owner.access_token)

    expect(rejected.status).toBe(200)
    expect(rejected.body).toMatchObject(error('invalid_input'))
    const text = toolErrorText(rejected.body)
    expect(text).toContain('retain your own user ID')
    expect(text).toContain('ownership')
  }

  expect(await h.db.select().from(postsTable).where(eq(postsTable.id, postId))).toEqual([
    beforePost,
  ])
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])
  expect(await h.db.select().from(editorialOperations)).toEqual([])
  expect((await readPost()).version).toBe(initial.version)

  const add = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: initial.version,
    creatorIds: ['owner', 'other'],
  }

  expect((await h.call('set_editorial_coauthors', add, readOnly.access_token)).body).toMatchObject(
    error('access_denied'),
  )
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])

  const applied = editorialAuthoring(
    (await h.call('set_editorial_coauthors', add, owner.access_token)).body,
  ).result.structuredContent

  expect(applied.post).toMatchObject({
    postId,
    creatorIds: ['other', 'owner'],
    draft: false,
  })
  expect((await readPost()).creatorIds).toEqual(['other', 'owner'])
  expect(
    (await h.db.select().from(postCreators).where(eq(postCreators.postId, postId)))
      .map((row) => row.creatorId)
      .toSorted(),
  ).toEqual(['other', 'owner'])
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  expect(
    editorialAuthoring((await h.call('set_editorial_coauthors', add, owner.access_token)).body)
      .result.structuredContent,
  ).toEqual(applied)
  expect(await h.db.select().from(editorialOperations)).toHaveLength(1)

  const remove = {
    requestId: crypto.randomUUID(),
    postId,
    expectedVersion: applied.post.version,
    creatorIds: ['owner'],
  }

  const removed = editorialAuthoring(
    (await h.call('set_editorial_coauthors', remove, owner.access_token)).body,
  ).result.structuredContent

  expect(removed.post.creatorIds).toEqual(['owner'])
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])

  expect(
    editorialAuthoring((await h.call('set_editorial_coauthors', add, owner.access_token)).body)
      .result.structuredContent,
  ).toEqual(applied)
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])

  const stale = await h.call(
    'set_editorial_coauthors',
    {
      requestId: crypto.randomUUID(),
      postId,
      expectedVersion: initial.version,
      creatorIds: ['owner', 'other'],
    },
    owner.access_token,
  )

  expect(stale.status).toBe(200)
  expect(stale.body).toMatchObject(error('conflict'))
  expect(await h.db.select().from(postCreators).where(eq(postCreators.postId, postId))).toEqual([
    { postId, creatorId: 'owner' },
  ])
}, 45_000)

test('production lifecycle commands require target consent and replay after unpublishing and deletion', async () => {
  await using h = await publishingFixture(
    'posts:read drafts:write micros:publish content:publish content:delete offline_access',
  )

  const created = h.result(
    (
      await h.call('create_micro_post', {
        requestId: crypto.randomUUID(),
        content: 'Disposable lifecycle integration fixture',
      })
    ).body,
  )

  if (!('version' in created.target)) throw new Error('Expected post version')

  const unpublish = {
    requestId: crypto.randomUUID(),
    target: {
      kind: 'micro',
      targetId: created.target.targetId,
      expectedVersion: created.target.version,
    },
  }

  const publishOnly = await h.tokens('content:publish offline_access')
  expect(
    (await h.call('unpublish_content', unpublish, publishOnly.access_token)).body,
  ).toMatchObject(error('access_denied'))
  const unpublished = h.result((await h.call('unpublish_content', unpublish)).body)
  expect(unpublished.target).toMatchObject({
    kind: 'micro',
    targetId: created.target.targetId,
    state: 'unpublished',
  })
  expect(await h.db.select().from(postsTable)).toMatchObject([{ draft: true }])
  expect(h.result((await h.call('unpublish_content', unpublish)).body)).toMatchObject({
    target: unpublished.target,
    replayed: true,
  })

  if (!('version' in unpublished.target)) throw new Error('Expected post version')

  const deletion = {
    requestId: crypto.randomUUID(),
    target: {
      kind: 'micro',
      targetId: unpublished.target.targetId,
      expectedVersion: unpublished.target.version,
    },
  }

  const deleteOnly = await h.tokens('content:delete offline_access')
  expect((await h.call('delete_content', deletion, deleteOnly.access_token)).body).toMatchObject(
    error('access_denied'),
  )
  const deleted = h.result((await h.call('delete_content', deletion)).body)
  expect(deleted.target.state).toBe('deleted')
  expect(await h.db.select().from(postsTable)).toEqual([])
  await h.restart()
  expect(h.result((await h.call('delete_content', deletion)).body)).toMatchObject({
    target: deleted.target,
    replayed: true,
  })
}, 30_000)

test('production admin catalogue deletion reads revision, deletes, replays and denies scoped or non-admin calls', async () => {
  await using h = await publishingFixture(
    'posts:read drafts:write catalogue:read catalogue:delete offline_access',
    { admin: true },
  )

  const labelId = await h.seedLabel('other')
  const admin = await h.tokens('catalogue:read catalogue:delete offline_access')
  const readOnly = await h.tokens('catalogue:read offline_access')
  const deleteOnly = await h.tokens('catalogue:delete offline_access')

  await h.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))
  const nonAdmin = await h.tokens('catalogue:read catalogue:delete offline_access', 'other')
  await h.db.update(user).set({ role: 'creator' }).where(eq(user.id, 'other'))

  const tools = async (token: typeof admin.access_token) =>
    listing(await (await h.rpc('tools/list', {}, token)).json()).result.tools.map(
      (tool) => tool.name,
    )

  const catalogueDeleteTools = [
    'get_music_entity_for_edit',
    'delete_artist',
    'delete_album',
    'delete_track',
    'delete_label',
  ]

  const adminTools = await tools(admin.access_token)

  for (const name of catalogueDeleteTools) expect(adminTools).toContain(name)

  for (const name of catalogueDeleteTools) {
    expect(await tools(readOnly.access_token)).not.toContain(name)
    expect(await tools(deleteOnly.access_token)).not.toContain(name)
  }

  const observed = catalogueEntityForEdit(
    (
      await h.call(
        'get_music_entity_for_edit',
        { entityType: 'label', entityId: labelId },
        admin.access_token,
      )
    ).body,
  ).result.structuredContent

  expect(observed).toEqual({
    entityType: 'label',
    entityId: labelId,
    name: `Label ${labelId}`,
    slug: `label-${labelId}`,
    revision: 0,
  })

  const deletion = {
    entityId: labelId,
    requestId: crypto.randomUUID(),
    expectedRevision: 0,
  }

  expect((await h.call('delete_label', deletion, readOnly.access_token)).body).toMatchObject(
    error('access_denied'),
  )
  expect(
    (
      await h.call(
        'get_music_entity_for_edit',
        { entityType: 'label', entityId: labelId },
        deleteOnly.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect((await h.call('delete_label', deletion, deleteOnly.access_token)).body).toMatchObject(
    error('access_denied'),
  )
  const deniedNonAdmin = await h.call('delete_label', deletion, nonAdmin.access_token)
  expect(deniedNonAdmin.status).toBe(401)
  expect(deniedNonAdmin.body).toBeNull()
  expect(
    await h.db.select().from(musicLabelsTable).where(eq(musicLabelsTable.id, labelId)),
  ).toHaveLength(1)

  const deleted = catalogueDeletion(
    (await h.call('delete_label', deletion, admin.access_token)).body,
  ).result.structuredContent

  expect(deleted).toMatchObject({
    entityType: 'label',
    entityId: labelId,
    deleted: true,
    replayed: false,
  })
  expect(
    await h.db.select().from(musicLabelsTable).where(eq(musicLabelsTable.id, labelId)),
  ).toEqual([])

  await h.restart()

  const replayed = catalogueDeletion(
    (await h.call('delete_label', deletion, admin.access_token)).body,
  ).result.structuredContent

  expect(replayed).toEqual({ ...deleted, replayed: true })
}, 30_000)

test('production creator authoring creates, reads, updates and publishes a show under exact scopes', async () => {
  await using h = await publishingFixture(
    'posts:read drafts:write creator:read creator:write content:publish offline_access',
  )

  const readOnly = await h.tokens('creator:read offline_access')
  const noPublish = await h.tokens('creator:read creator:write offline_access')

  const createInput = {
    requestId: crypto.randomUUID(),
    title: 'Disposable Registry Show',
    slug: 'disposable-registry-show',
    content: 'Original **show** body',
    tags: ['Hip Hop'],
  }

  const readOnlyTools = listing(
    await (await h.rpc('tools/list', {}, readOnly.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(readOnlyTools).toContain('get_show_for_edit')
  expect(readOnlyTools).not.toContain('create_show')
  expect(
    (
      await h.call(
        'create_show',
        { ...createInput, requestId: crypto.randomUUID(), title: 'Denied', slug: 'denied' },
        readOnly.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(await h.db.select().from(showsTable)).toEqual([])

  const created = h.result((await h.call('create_show', createInput)).body)

  expect(created).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'show', revision: 0, state: 'unpublished' },
  })
  const showId = created.target.targetId

  expect(h.result((await h.call('create_show', createInput)).body)).toMatchObject({
    replayed: true,
    target: created.target,
  })
  expect(
    (await h.call('create_show', { ...createInput, requestId: crypto.randomUUID() })).body,
  ).toMatchObject(error('conflict'))

  const read = showForEdit((await h.call('get_show_for_edit', { target: { id: showId } })).body)
    .result.structuredContent

  expect(read.show).toMatchObject({
    id: showId,
    slug: 'disposable-registry-show',
    title: 'Disposable Registry Show',
    description: null,
    content: 'Original **show** body',
    draft: true,
    revision: 0,
    tags: ['hip hop'],
    hostIds: ['owner'],
    thumbnailUrl: null,
    bannerImageUrl: null,
  })

  const updateInput = {
    requestId: crypto.randomUUID(),
    target: { id: showId },
    expectedRevision: 0,
    title: 'Updated Registry Show',
    description: 'Updated show description',
    content: 'Updated **show** body',
    tags: ['ambient'],
  }

  const updated = h.result((await h.call('update_show_metadata', updateInput)).body)

  expect(updated).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'show', targetId: showId, revision: 1, state: 'unpublished' },
  })
  expect(h.result((await h.call('update_show_metadata', updateInput)).body)).toMatchObject({
    replayed: true,
    target: updated.target,
  })
  expect(
    (
      await h.call('update_show_metadata', {
        ...updateInput,
        requestId: crypto.randomUUID(),
      })
    ).body,
  ).toMatchObject(error('conflict'))

  const noPublishTools = listing(
    await (await h.rpc('tools/list', {}, noPublish.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(noPublishTools).toContain('update_show_metadata')
  expect(noPublishTools).not.toContain('publish_show')

  const publishInput = {
    requestId: crypto.randomUUID(),
    target: { id: showId },
    expectedRevision: 1,
  }

  expect((await h.call('publish_show', publishInput, noPublish.access_token)).body).toMatchObject(
    error('access_denied'),
  )

  const published = h.result((await h.call('publish_show', publishInput)).body)

  expect(published).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'show', targetId: showId, revision: 2, state: 'published' },
  })

  const [stored] = await h.db.select().from(showsTable).where(eq(showsTable.id, showId))

  expect(stored).toMatchObject({
    id: showId,
    slug: 'disposable-registry-show',
    title: 'Updated Registry Show',
    description: 'Updated show description',
    content: 'Updated **show** body',
    draft: false,
    revision: 2,
  })
  expect(await h.db.select().from(showCreators).where(eq(showCreators.showId, showId))).toEqual([
    { showId, creatorId: 'owner' },
  ])

  const after = showForEdit(
    (await h.call('get_show_for_edit', { target: { slug: 'disposable-registry-show' } })).body,
  ).result.structuredContent

  expect(after.show).toMatchObject({
    id: showId,
    title: 'Updated Registry Show',
    description: 'Updated show description',
    content: 'Updated **show** body',
    draft: false,
    revision: 2,
    tags: ['ambient'],
    hostIds: ['owner'],
  })
}, 60_000)

test('production creator authoring updates mix metadata and staged media before publication', async () => {
  await using h = await publishingFixture(
    'posts:read drafts:write creator:read creator:write assets:upload content:publish offline_access',
  )

  const metadataOnly = await h.tokens('creator:read creator:write offline_access')

  const metadataOnlyTools = listing(
    await (await h.rpc('tools/list', {}, metadataOnly.access_token)).json(),
  ).result.tools.map((tool) => tool.name)

  expect(metadataOnlyTools).toContain('update_mix_metadata')
  expect(metadataOnlyTools).not.toContain('publish_mix')
  expect(metadataOnlyTools).not.toContain('prepare_artwork_upload')
  expect(metadataOnlyTools).not.toContain('replace_mix_artwork')
  expect(metadataOnlyTools).not.toContain('replace_mix_audio')

  const initialAudioBody = 'disposable audio bytes'

  const initialAudioInput = {
    requestId: crypto.randomUUID(),
    fileName: 'disposable-audio.mp3',
    contentType: 'audio/mpeg',
    fileSize: initialAudioBody.length,
    contentMd5: md5(initialAudioBody),
  }

  const initialAudio = preparedAudio(
    (await h.call('prepare_mix_audio_upload', initialAudioInput)).body,
  ).result.structuredContent

  expect(initialAudio.upload.key).toMatch(/^private\/owner\/audio\//)
  expect(initialAudio.upload.uploadUrl).toContain(encodeURIComponent(initialAudio.upload.key))
  h.stageUpload(initialAudio.upload.key, initialAudioBody, initialAudio.upload.assetId)

  const createInput = {
    requestId: crypto.randomUUID(),
    upload: initialAudioInput,
    title: 'Disposable Production Mix',
    content: 'Original mix body',
    description: 'Original mix description',
  }

  const created = h.result((await h.call('create_draft_mix', createInput)).body)

  expect(created).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'mix', revision: 0, state: 'unpublished' },
  })
  const mixId = created.target.targetId

  expect(h.result((await h.call('create_draft_mix', createInput)).body)).toMatchObject({
    replayed: true,
    target: created.target,
  })

  const metadataInput = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 0,
    title: 'Updated Production Mix',
    description: 'Updated mix description',
    tags: ['Hip-Hop', 'ambient'],
  }

  const updated = h.result((await h.call('update_mix_metadata', metadataInput)).body)

  expect(updated).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 1, state: 'unpublished' },
  })
  expect(h.result((await h.call('update_mix_metadata', metadataInput)).body)).toMatchObject({
    replayed: true,
    target: updated.target,
  })

  const replacementAudioBody = 'disposable replacement audio'

  const replacementAudioInput = {
    requestId: crypto.randomUUID(),
    fileName: 'replacement-audio.mp3',
    contentType: 'audio/mpeg',
    fileSize: replacementAudioBody.length,
    contentMd5: md5(replacementAudioBody),
  }

  const replacementAudio = preparedAudio(
    (await h.call('prepare_mix_audio_upload', replacementAudioInput)).body,
  ).result.structuredContent

  h.stageUpload(replacementAudio.upload.key, replacementAudioBody, replacementAudio.upload.assetId)

  const replaceAudioInput = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 1,
    upload: replacementAudioInput,
  }

  const audioReplaced = h.result((await h.call('replace_mix_audio', replaceAudioInput)).body)

  expect(audioReplaced).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 2, state: 'unpublished' },
  })

  const coverBody = 'disposable cover bytes'

  const coverInput = {
    requestId: crypto.randomUUID(),
    fileName: 'disposable-cover.png',
    contentType: 'image/png',
    fileSize: coverBody.length,
    contentMd5: md5(coverBody),
  }

  const cover = preparedArtwork((await h.call('prepare_artwork_upload', coverInput)).body).result
    .structuredContent

  expect(cover.upload.headers['x-amz-meta-artwork-receipt']).toBe(cover.upload.assetId)
  h.stageUpload(cover.upload.key, coverBody, cover.upload.assetId)

  const bannerBody = 'disposable banner bytes'

  const bannerInput = {
    requestId: crypto.randomUUID(),
    fileName: 'disposable-banner.png',
    contentType: 'image/png',
    fileSize: bannerBody.length,
    contentMd5: md5(bannerBody),
  }

  const banner = preparedArtwork((await h.call('prepare_artwork_upload', bannerInput)).body).result
    .structuredContent

  expect(banner.upload.headers['x-amz-meta-artwork-receipt']).toBe(banner.upload.assetId)
  h.stageUpload(banner.upload.key, bannerBody, banner.upload.assetId)

  const replaceArtworkInput = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 2,
    coverUpload: coverInput,
    bannerUpload: bannerInput,
  }

  const artworkReplaced = h.result((await h.call('replace_mix_artwork', replaceArtworkInput)).body)

  expect(artworkReplaced).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 3, state: 'unpublished' },
  })

  const [draftMix] = await h.db.select().from(audioTable).where(eq(audioTable.id, mixId))

  expect(draftMix).toMatchObject({
    title: 'Updated Production Mix',
    description: 'Updated mix description',
    content: 'Original mix body',
    draft: true,
    revision: 3,
    url: h.assetUrl(replacementAudio.upload.key),
    thumbnailUrl: cover.upload.publicUrl,
    bannerImageUrl: banner.upload.publicUrl,
  })

  const attachments = await h.db
    .select()
    .from(uploadAssetsTable)
    .where(eq(uploadAssetsTable.attachedToId, mixId))

  expect(attachments).toHaveLength(4)
  expect(attachments.every((asset) => asset.status === 'attached')).toBe(true)

  const publishInput = {
    requestId: crypto.randomUUID(),
    target: { id: mixId },
    expectedRevision: 3,
  }

  const published = h.result((await h.call('publish_mix', publishInput)).body)

  expect(published).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'mix', targetId: mixId, revision: 4, state: 'published' },
  })

  const publicKey = (key: string) => key.replace(/^private\//, 'public/')
  const [liveMix] = await h.db.select().from(audioTable).where(eq(audioTable.id, mixId))

  expect(liveMix).toMatchObject({
    title: 'Updated Production Mix',
    description: 'Updated mix description',
    draft: false,
    revision: 4,
    url: h.assetUrl(publicKey(replacementAudio.upload.key)),
    thumbnailUrl: h.assetUrl(publicKey(cover.upload.key)),
    bannerImageUrl: h.assetUrl(publicKey(banner.upload.key)),
  })
  expect(h.objects.get(publicKey(replacementAudio.upload.key))).toBe(replacementAudioBody)
  expect(h.objects.get(publicKey(cover.upload.key))).toBe(coverBody)
  expect(h.objects.get(publicKey(banner.upload.key))).toBe(bannerBody)
  expect(h.copies).toHaveLength(3)
  expect(h.copies).toEqual(
    expect.arrayContaining([
      {
        source: replacementAudio.upload.key,
        destination: publicKey(replacementAudio.upload.key),
      },
      { source: cover.upload.key, destination: publicKey(cover.upload.key) },
      { source: banner.upload.key, destination: publicKey(banner.upload.key) },
    ]),
  )
}, 60_000)

test('production release authoring enforces scopes, isolates private drafts, allows admin access and completes an owned-label round trip', async () => {
  await using h = await publishingFixture(
    'posts:read drafts:write creator:read creator:write assets:upload content:publish content:delete offline_access',
  )

  const labelId = await h.seedLabel()
  const readOnly = await h.tokens('creator:read offline_access')
  const metadataOnly = await h.tokens('creator:read creator:write offline_access')

  const noDelete = await h.tokens(
    'creator:read creator:write assets:upload content:publish offline_access',
  )

  const deleteOnly = await h.tokens('content:delete offline_access')
  const deniedBytes = 'denied release artwork'

  const deniedCreate = await h.call(
    'create_release',
    {
      requestId: crypto.randomUUID(),
      title: 'private release denied sentinel',
      content: 'private release denied sentinel',
      labelId,
      releaseDate: '2026-12-01T00:00:00.000Z',
    },
    readOnly.access_token,
  )

  expect(deniedCreate.body).toMatchObject(error('access_denied'))
  expect(JSON.stringify(deniedCreate.body)).not.toContain('private release denied sentinel')
  expect(
    (
      await h.call(
        'prepare_release_artwork_upload',
        {
          requestId: crypto.randomUUID(),
          fileName: 'denied.png',
          contentType: 'image/png',
          fileSize: deniedBytes.length,
          contentMd5: md5(deniedBytes),
        },
        metadataOnly.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(
    (
      await h.call(
        'delete_release',
        {
          requestId: crypto.randomUUID(),
          target: { id: crypto.randomUUID() },
          expectedRevision: 0,
        },
        deleteOnly.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(await h.db.select().from(releasesTable)).toEqual([])
  expect(await h.db.select().from(uploadAssetsTable)).toEqual([])

  const createInput = {
    requestId: crypto.randomUUID(),
    title: 'Disposable Release Sentinel',
    slug: 'disposable-release-qa',
    description: 'private release description sentinel',
    content: 'Original **release** body private sentinel',
    labelId,
    releaseDate: '2026-12-01T00:00:00.000Z',
    tags: ['Hip Hop'],
    streamingLinks: [
      { platform: 'Bandcamp', url: 'https://owner.example.test/album/private-sentinel' },
    ],
  }

  const created = releaseResult((await h.call('create_release', createInput)).body).result
    .structuredContent

  expect(created).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', revision: 0, state: 'unpublished' },
  })
  const releaseId = created.target.targetId

  expect(
    releaseResult((await h.call('create_release', createInput)).body).result.structuredContent,
  ).toMatchObject({ replayed: true, target: created.target })
  expect(
    (await h.call('create_release', { ...createInput, requestId: crypto.randomUUID() })).body,
  ).toMatchObject(error('conflict'))

  const [stored] = await h.db.select().from(releasesTable).where(eq(releasesTable.id, releaseId))

  expect(stored).toMatchObject({
    title: 'Disposable Release Sentinel',
    slug: 'disposable-release-qa',
    description: 'private release description sentinel',
    content: 'Original **release** body private sentinel',
    draft: true,
    revision: 0,
    labelId,
  })
  expect(stored?.lastOperationId).toHaveLength(36)

  const ownerRead = releaseForEdit(
    (await h.call('get_release_for_edit', { target: { slug: 'disposable-release-qa' } })).body,
  ).result.structuredContent

  expect(ownerRead.release).toMatchObject({
    id: releaseId,
    slug: 'disposable-release-qa',
    title: 'Disposable Release Sentinel',
    description: 'private release description sentinel',
    content: 'Original **release** body private sentinel',
    draft: true,
    revision: 0,
    tags: ['hip hop'],
    labelId,
    releaseDate: '2026-12-01T00:00:00.000Z',
    streamingLinks: [
      { platform: 'Bandcamp', url: 'https://owner.example.test/album/private-sentinel' },
    ],
    thumbnailUrl: null,
  })

  const outsider = await h.tokens(
    'creator:read creator:write assets:upload content:publish content:delete offline_access',
    'other',
  )

  const outsiderRead = await h.call(
    'get_release_for_edit',
    { target: { id: releaseId } },
    outsider.access_token,
  )

  expect(outsiderRead.body).toMatchObject(error('access_denied'))
  expect(JSON.stringify(outsiderRead.body)).not.toContain('Disposable Release Sentinel')
  expect(JSON.stringify(outsiderRead.body)).not.toContain('private release description sentinel')
  expect(JSON.stringify(outsiderRead.body)).not.toContain('private-sentinel')
  expect(
    (
      await h.call(
        'update_release_metadata',
        {
          requestId: crypto.randomUUID(),
          target: { id: releaseId },
          expectedRevision: 0,
          title: 'Outsider private sentinel',
        },
        outsider.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(
    (
      await h.call(
        'publish_release',
        { requestId: crypto.randomUUID(), target: { id: releaseId }, expectedRevision: 0 },
        outsider.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(
    (
      await h.call(
        'unpublish_release',
        { requestId: crypto.randomUUID(), target: { id: releaseId }, expectedRevision: 0 },
        outsider.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))

  const outsiderDelete = await h.call(
    'delete_release',
    { requestId: crypto.randomUUID(), target: { id: releaseId }, expectedRevision: 0 },
    outsider.access_token,
  )

  expect(outsiderDelete.body).toMatchObject(error('access_denied'))
  expect(JSON.stringify(outsiderDelete.body)).not.toContain('private release description sentinel')
  expect(
    (
      await h.call(
        'create_release',
        {
          ...createInput,
          requestId: crypto.randomUUID(),
          title: 'Outsider release',
          slug: 'outsider-release',
          content: 'Outsider content',
        },
        outsider.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(
    await h.db.select().from(releasesTable).where(eq(releasesTable.id, releaseId)),
  ).toMatchObject([
    {
      title: 'Disposable Release Sentinel',
      description: 'private release description sentinel',
      draft: true,
      revision: 0,
    },
  ])
  expect(await h.db.select().from(releasesTable)).toHaveLength(1)

  const draftPublic = await h.publicRead('/api/content/releases/disposable-release-qa')

  expect(draftPublic.status).toBe(404)
  expect(await draftPublic.text()).not.toContain('private release description sentinel')

  const updateInput = {
    requestId: crypto.randomUUID(),
    target: { slug: 'disposable-release-qa' },
    expectedRevision: 0,
    title: 'Updated Disposable Release',
    description: null,
    slug: 'disposable-release-qa-updated',
    content: 'Updated **release** body',
    tags: ['Dub Techno'],
    releaseDate: '2027-01-15T12:00:00.000Z',
    streamingLinks: [{ platform: 'Spotify', url: 'https://open.spotify.com/album/updated' }],
  }

  const updated = releaseResult((await h.call('update_release_metadata', updateInput)).body).result
    .structuredContent

  expect(updated).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 1, state: 'unpublished' },
  })
  expect(
    releaseResult((await h.call('update_release_metadata', updateInput)).body).result
      .structuredContent,
  ).toMatchObject({ replayed: true, target: updated.target })
  expect(
    (
      await h.call('update_release_metadata', {
        ...updateInput,
        target: { id: releaseId },
        requestId: crypto.randomUUID(),
      })
    ).body,
  ).toMatchObject(error('conflict'))

  const coverBody = 'disposable release cover bytes'

  const coverInput = {
    requestId: crypto.randomUUID(),
    fileName: 'release-cover.png',
    contentType: 'image/png',
    fileSize: coverBody.length,
    contentMd5: md5(coverBody),
  }

  const preparedCover = preparedReleaseArtwork(
    (await h.call('prepare_release_artwork_upload', coverInput)).body,
  ).result.structuredContent

  expect(preparedCover.upload.key).toMatch(/^private\/owner\/image\//)
  expect(preparedCover.upload.headers['x-amz-meta-artwork-receipt']).toBe(
    preparedCover.upload.assetId,
  )

  const preparedCoverReplay = preparedReleaseArtwork(
    (await h.call('prepare_release_artwork_upload', coverInput)).body,
  ).result.structuredContent

  expect(preparedCoverReplay.upload).toMatchObject({
    requestId: coverInput.requestId,
    assetId: preparedCover.upload.assetId,
    key: preparedCover.upload.key,
    fileSize: coverBody.length,
  })
  expect(
    (
      await h.call('prepare_release_artwork_upload', {
        ...coverInput,
        fileName: 'changed-release-cover.png',
      })
    ).body,
  ).toMatchObject(error('conflict'))

  const replaceArtworkInput = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 1,
    coverUpload: coverInput,
  }

  h.stageUpload(preparedCover.upload.key, coverBody, 'wrong-artwork-receipt')
  expect((await h.call('replace_release_artwork', replaceArtworkInput)).body).toMatchObject(
    error('invalid_input'),
  )

  const [rejectedArtwork] = await h.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(rejectedArtwork).toMatchObject({ revision: 1, thumbnailUrl: null })

  h.stageUpload(preparedCover.upload.key, coverBody, preparedCover.upload.assetId)

  const artworkReplaced = releaseResult(
    (await h.call('replace_release_artwork', replaceArtworkInput)).body,
  ).result.structuredContent

  expect(artworkReplaced).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 2, state: 'unpublished' },
  })
  expect(
    releaseResult((await h.call('replace_release_artwork', replaceArtworkInput)).body).result
      .structuredContent,
  ).toMatchObject({ replayed: true, target: artworkReplaced.target })
  expect(
    await h.db
      .select()
      .from(uploadAssetsTable)
      .where(eq(uploadAssetsTable.attachedToId, releaseId)),
  ).toMatchObject([{ status: 'attached', attachedToTable: 'releases' }])

  const publishInput = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 2,
  }

  const published = releaseResult((await h.call('publish_release', publishInput)).body).result
    .structuredContent

  expect(published).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 3, state: 'published' },
  })
  expect(
    releaseResult((await h.call('publish_release', publishInput)).body).result.structuredContent,
  ).toMatchObject({ replayed: true, target: published.target })
  expect(
    (
      await h.call('publish_release', {
        ...publishInput,
        requestId: crypto.randomUUID(),
      })
    ).body,
  ).toMatchObject(error('conflict'))

  const publicKey = (key: string) => key.replace(/^private\//, 'public/')
  const publicCoverKey = publicKey(preparedCover.upload.key)

  const [publishedRow] = await h.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(publishedRow).toMatchObject({
    title: 'Updated Disposable Release',
    description: null,
    slug: 'disposable-release-qa-updated',
    content: 'Updated **release** body',
    draft: false,
    revision: 3,
    labelId,
    thumbnailUrl: h.assetUrl(publicCoverKey),
  })
  expect(h.objects.get(publicCoverKey)).toBe(coverBody)
  expect(h.copies).toEqual([{ source: preparedCover.upload.key, destination: publicCoverKey }])

  const publishedPublic = await h.publicRead('/api/content/releases/disposable-release-qa-updated')

  expect(publishedPublic.status).toBe(200)
  const publishedText = await publishedPublic.text()
  expect(publishedText).toContain('Updated Disposable Release')
  expect(publishedText).toContain('Updated **release** body')

  const unpublishInput = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 3,
  }

  const unpublished = releaseResult((await h.call('unpublish_release', unpublishInput)).body).result
    .structuredContent

  expect(unpublished).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 4, state: 'unpublished' },
  })
  expect(
    releaseResult((await h.call('unpublish_release', unpublishInput)).body).result
      .structuredContent,
  ).toMatchObject({ replayed: true, target: unpublished.target })
  expect(
    (
      await h.call('unpublish_release', {
        ...unpublishInput,
        requestId: crypto.randomUUID(),
      })
    ).body,
  ).toMatchObject(error('conflict'))

  const [unpublishedRow] = await h.db
    .select()
    .from(releasesTable)
    .where(eq(releasesTable.id, releaseId))

  expect(unpublishedRow).toMatchObject({ draft: true, revision: 4 })
  expect(h.objects.get(publicCoverKey)).toBe(coverBody)
  expect(h.copies).toHaveLength(1)

  const unpublishedPublic = await h.publicRead(
    '/api/content/releases/disposable-release-qa-updated',
  )

  expect(unpublishedPublic.status).toBe(404)
  expect(await unpublishedPublic.text()).not.toContain('Updated Disposable Release')

  await h.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'other'))
  const admin = await h.tokens('creator:read creator:write offline_access', 'other')

  const adminRead = releaseForEdit(
    (await h.call('get_release_for_edit', { target: { id: releaseId } }, admin.access_token)).body,
  ).result.structuredContent

  expect(adminRead.release).toMatchObject({
    id: releaseId,
    title: 'Updated Disposable Release',
    draft: true,
    revision: 4,
  })

  const adminUpdateInput = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 4,
    title: 'Admin Updated Release',
  }

  const adminUpdated = releaseResult(
    (await h.call('update_release_metadata', adminUpdateInput, admin.access_token)).body,
  ).result.structuredContent

  expect(adminUpdated).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 5, state: 'unpublished' },
  })
  expect(
    await h.db.select().from(releasesTable).where(eq(releasesTable.id, releaseId)),
  ).toMatchObject([{ title: 'Admin Updated Release', revision: 5, draft: true }])

  expect(
    (
      await h.call(
        'delete_release',
        {
          requestId: crypto.randomUUID(),
          target: { id: releaseId },
          expectedRevision: 5,
        },
        noDelete.access_token,
      )
    ).body,
  ).toMatchObject(error('access_denied'))
  expect(
    await h.db.select().from(releasesTable).where(eq(releasesTable.id, releaseId)),
  ).toHaveLength(1)

  const deletion = {
    requestId: crypto.randomUUID(),
    target: { id: releaseId },
    expectedRevision: 5,
  }

  const deleted = releaseResult((await h.call('delete_release', deletion)).body).result
    .structuredContent

  expect(deleted).toMatchObject({
    status: 'applied',
    replayed: false,
    target: { kind: 'release', targetId: releaseId, revision: 6, state: 'deleted' },
  })
  expect(
    releaseResult((await h.call('delete_release', deletion)).body).result.structuredContent,
  ).toMatchObject({ replayed: true, target: deleted.target })
  expect((await h.call('delete_release', { ...deletion, expectedRevision: 6 })).body).toMatchObject(
    error('conflict'),
  )

  expect(await h.db.select().from(releasesTable).where(eq(releasesTable.id, releaseId))).toEqual([])
  expect(
    await h.db
      .select()
      .from(entityLabelsTable)
      .where(
        and(eq(entityLabelsTable.entityType, 'release'), eq(entityLabelsTable.entityId, releaseId)),
      ),
  ).toEqual([])
  expect(
    await h.db.select().from(musicLabelsTable).where(eq(musicLabelsTable.id, labelId)),
  ).toHaveLength(1)
  expect(h.objects.get(publicCoverKey)).toBe(coverBody)
  expect(h.copies).toHaveLength(1)
}, 90_000)

test('production MCP updates a published tweet at the same identity and requires micro consent', async () => {
  await using h = await publishingFixture()

  const created = h.result(
    (
      await h.call('create_micro_post', {
        requestId: crypto.randomUUID(),
        content: 'Original listening list',
      })
    ).body,
  )

  if (!('version' in created.target)) throw new Error('Expected post version')

  const input = {
    requestId: crypto.randomUUID(),
    postId: created.target.targetId,
    expectedVersion: created.target.version,
    content: 'Credited album list\n\n::album{id="disposable-album" tracks="false"}',
  }

  expect((await h.call('update_micro_post', input, h.reader.access_token)).body).toMatchObject(
    error('access_denied'),
  )
  const edited = h.result((await h.call('update_micro_post', input)).body)
  expect(edited.target).toMatchObject({
    kind: 'micro',
    targetId: created.target.targetId,
    state: 'published',
  })
  expect(edited.target).not.toMatchObject({ version: created.target.version })
  expect(await h.db.select().from(postsTable)).toMatchObject([
    {
      id: created.target.targetId,
      slug: `micro-${created.target.targetId}`,
      type: 'micro',
      draft: false,
      content: input.content,
    },
  ])
}, 30_000)

test('native quotes preserve exact content, original source and top-level semantics across concurrent replay and restart', async () => {
  await using h = await publishingFixture()

  const source = h.result(
    (
      await h.call('create_micro_post', {
        requestId: crypto.randomUUID(),
        content: 'Original source',
      })
    ).body,
  )

  const before = await h.db
    .select()
    .from(postsTable)
    .where(eq(postsTable.id, source.target.targetId))

  const input = {
    requestId: crypto.randomUUID(),
    quotedPostId: source.target.targetId,
    content: 'Exact quote text.\n\nSecond paragraph.',
  }

  const quotes = await Promise.all(
    [1, 2].map(async (id) =>
      h.result((await h.call('quote_micro_post', input, h.publisher.access_token, id)).body),
    ),
  )

  expect(quotes[0]?.target).toEqual(quotes[1]?.target)
  const quote = quotes[0]

  if (!quote) throw new Error('Missing quote')

  if (!('version' in quote.target)) throw new Error('Missing quote version')
  expect(
    await h.db.select().from(postsTable).where(eq(postsTable.id, quote.target.targetId)),
  ).toMatchObject([
    {
      quotedPostId: input.quotedPostId,
      content: input.content,
      parentPostId: null,
      rootPostId: null,
      depth: 0,
      draft: false,
    },
  ])
  expect(
    await h.db.select().from(postsTable).where(eq(postsTable.id, source.target.targetId)),
  ).toEqual(before)
  expect(await h.db.select().from(postsTable)).toHaveLength(2)
  expect(await h.db.select().from(mcpOperations)).toHaveLength(2)
  expect((await h.version(quote.target.targetId)).version).toBe(quote.target.version)
  await h.restart()
  expect(h.result((await h.call('quote_micro_post', input)).body)).toMatchObject({
    replayed: true,
    target: quote.target,
  })
  expect((await h.call('quote_micro_post', { ...input, content: 'Changed' })).body).toMatchObject(
    error('conflict'),
  )
  const read = await h.publicRead(`/api/content/posts/micro/by-id/${quote.target.targetId}`)
  expect(read.status).toBe(200)
  const body = JSON.stringify(await read.json())
  expect(body).toContain(input.quotedPostId)
  const screenPath = `/api/content/posts/micro/micro-${quote.target.targetId}/screen`
  const screen = await h.publicRead(screenPath)
  expect(screen.status).toBe(200)
  expect(JSON.stringify(await screen.json())).toContain('Original source')
  await h.db.update(postsTable).set({ draft: true }).where(eq(postsTable.id, input.quotedPostId))
  const hidden = await h.publicRead(screenPath)
  expect(hidden.status).toBe(404)
  expect(JSON.stringify(await hidden.json())).not.toContain('Original source')
  expect(h.copies).toEqual([])
  await createMcpOperationStore(h.database).pruneExpired(Date.now() + 86_400_001)
  expect((await h.call('quote_micro_post', input)).body).toMatchObject(error('expired'))
  expect(await h.db.select().from(postsTable)).toHaveLength(2)
}, 60_000)

test('quotes refuse missing, private, non-micro and moderated targets and do not accept reply fields', async () => {
  await using h = await publishingFixture()
  const id = crypto.randomUUID()
  const input = { requestId: crypto.randomUUID(), quotedPostId: id, content: 'Quote' }
  expect((await h.call('quote_micro_post', input)).body).toMatchObject(error('not_found'))
  await h.db
    .insert(postsTable)
    .values({ id, slug: id, type: 'post', draft: false, content: 'Source' })
  await h.db.insert(postCreators).values({ postId: id, creatorId: 'other' })
  expect((await h.call('quote_micro_post', input)).body).toMatchObject(error('not_found'))
  await h.db.update(postsTable).set({ type: 'micro', draft: true }).where(eq(postsTable.id, id))
  expect((await h.call('quote_micro_post', input)).body).toMatchObject(error('not_found'))
  await h.db.update(postsTable).set({ draft: false }).where(eq(postsTable.id, id))
  await h.db.update(user).set({ banned: true }).where(eq(user.id, 'other'))
  expect((await h.call('quote_micro_post', input)).body).toMatchObject(error('not_found'))
  await h.db.update(user).set({ banned: false }).where(eq(user.id, 'other'))
  expect((await h.call('quote_micro_post', { ...input, parentPostId: id })).body).toMatchObject({
    result: { isError: true },
  })
  expect((await h.call('quote_micro_post', input, h.reader.access_token)).body).toMatchObject(
    error('access_denied'),
  )
  expect(await h.db.select().from(postsTable)).toHaveLength(1)
  expect(await h.db.select().from(mcpOperations)).toEqual([])
}, 30_000)

test('quotes recheck source ancestry inside INSERT and roll back a hidden-root race', async () => {
  await using h = await publishingFixture()
  const root = crypto.randomUUID()
  const reply = crypto.randomUUID()
  await h.db.insert(postsTable).values([
    { id: root, slug: root, type: 'micro', content: 'Root', draft: false },
    {
      id: reply,
      slug: reply,
      type: 'micro',
      content: 'Reply',
      draft: false,
      parentPostId: root,
      rootPostId: root,
      depth: 1,
    },
  ])
  await h.db.insert(postCreators).values([
    { postId: root, creatorId: 'other' },
    { postId: reply, creatorId: 'other' },
  ])
  const input = { requestId: crypto.randomUUID(), quotedPostId: reply, content: 'Quote a reply' }
  const before = await h.db.select().from(postsTable)
  await h.database
    .prepare(`CREATE TRIGGER hide_quote_root AFTER INSERT ON mcp_operations
    BEGIN UPDATE posts SET draft=1 WHERE id='${root}'; END`)
    .run()
  await h.database
    .prepare(`CREATE TRIGGER restore_quote_root AFTER INSERT ON posts
    WHEN NEW.quoted_post_id='${reply}'
    BEGIN UPDATE posts SET draft=0 WHERE id='${root}'; END`)
    .run()
  expect((await h.call('quote_micro_post', input)).body).toMatchObject({
    result: { isError: true },
  })
  expect(await h.db.select().from(postsTable)).toEqual(before)
  expect(await h.db.select().from(mcpOperations)).toEqual([])
  await h.database.prepare('DROP TRIGGER hide_quote_root').run()
  const quote = h.result((await h.call('quote_micro_post', input)).body)
  expect(
    await h.db.select().from(postsTable).where(eq(postsTable.id, quote.target.targetId)),
  ).toMatchObject([{ quotedPostId: reply, parentPostId: null, rootPostId: null, depth: 0 }])
}, 30_000)

test('lost micro acknowledgements, concurrent retries and a new handler return one persisted post and receipt', async () => {
  await using h = await publishingFixture()

  const input = {
    requestId: crypto.randomUUID(),
    content: 'Clicks n cuts. A disposable note.\n\n#hip hop',
    tags: ['ambient', 'dub_techno', 'dub-techno'],
  }

  const first = h.result((await h.call('create_micro_post', input)).body)

  await h.restart()

  const retries = await Promise.all(
    [2, 3, 4].map(async (id) =>
      h.result((await h.call('create_micro_post', input, h.publisher.access_token, id)).body),
    ),
  )

  for (const retry of retries) expect(retry).toMatchObject({ replayed: true, target: first.target })
  const rows = await h.db.select().from(postsTable)
  expect(rows).toHaveLength(1)
  expect(rows[0]).toMatchObject({ id: first.target.targetId, content: input.content, draft: false })
  expect(await h.db.select().from(mcpOperations)).toHaveLength(1)
  expect(
    (await h.call('create_micro_post', { ...input, content: 'Different input' })).body,
  ).toMatchObject(error('conflict'))

  const read = await h.publicRead(`/api/content/posts/micro/by-id/${first.target.targetId}`)
  expect(read.status).toBe(200)
  const saved = await read.json()
  expect(saved).toMatchObject({
    content: input.content,
    tags: ['ambient', 'dub techno', 'hip hop'],
  })

  await createMcpOperationStore(h.database).pruneExpired(Date.now() + 86_400_001)
  expect((await h.call('create_micro_post', input)).body).toMatchObject(error('expired'))
  expect(await h.db.select().from(postsTable)).toHaveLength(1)
}, 30_000)

test('a published micro preserves native track and album cards for anonymous readers', async () => {
  await using h = await publishingFixture()
  const albumId = crypto.randomUUID()
  const trackId = crypto.randomUUID()
  await h.db.insert(musicAlbumsTable).values({
    id: albumId,
    slug: albumId,
    title: 'Disposable album',
    artistNames: ['Fixture artist'],
  })
  await h.db.insert(musicTracksTable).values({
    id: trackId,
    slug: trackId,
    title: 'Disposable track',
    artistNames: ['Fixture artist'],
    albumId,
  })
  const content = `Found this again.\n\n::track{id="${trackId}"}\n\nI ought to check out the album.\n\n::album{id="${albumId}" tracks="false"}`

  const published = h.result(
    (
      await h.call('create_micro_post', {
        requestId: crypto.randomUUID(),
        content,
      })
    ).body,
  )

  const read = await h.publicRead(`/api/content/posts/micro/by-id/${published.target.targetId}`)
  expect(read.status).toBe(200)
  const body = JSON.stringify(await read.json())
  expect(body).toContain('Disposable track')
  expect(body).toContain('Disposable album')
  expect(body).not.toContain('unavailable')
}, 30_000)

test('reply retries retain one derived thread position and reject a newly private parent', async () => {
  await using h = await publishingFixture()

  const root = h.result(
    (
      await h.call('create_micro_post', {
        requestId: crypto.randomUUID(),
        content: 'Thread root',
      })
    ).body,
  )

  const input = {
    requestId: crypto.randomUUID(),
    parentPostId: root.target.targetId,
    content: 'One reply',
  }

  const replies = await Promise.all(
    [1, 2].map(async (id) =>
      h.result((await h.call('reply_to_micro_post', input, h.publisher.access_token, id)).body),
    ),
  )

  expect(replies[0]?.target).toEqual(replies[1]?.target)
  const rows = await h.db.select().from(postsTable)
  expect(rows).toHaveLength(2)
  expect(rows.find((row) => row.id === replies[0]?.target.targetId)).toMatchObject({
    parentPostId: root.target.targetId,
    rootPostId: root.target.targetId,
    depth: 1,
  })

  await h.db.update(postsTable).set({ draft: true }).where(eq(postsTable.id, root.target.targetId))
  expect(
    (await h.call('reply_to_micro_post', { ...input, requestId: crypto.randomUUID() })).body,
  ).toMatchObject(error('not_found'))
  expect(await h.db.select().from(postsTable)).toHaveLength(2)
}, 30_000)

const seedEditorial = async (h: Awaited<ReturnType<typeof publishingFixture>>, owner = 'owner') => {
  const id = crypto.randomUUID()
  const cover = 'private/owner/image/cover/cover.png'
  const banner = 'private/owner/image/banner/banner.png'
  h.objects.set(cover, 'cover bytes')
  h.objects.set(banner, 'banner bytes')
  await h.db.insert(postsTable).values({
    id,
    slug: id,
    type: 'post',
    title: 'A disposable editorial',
    content: `![Banner](${h.assetUrl(banner)})\n\nKeep this prose.`,
    thumbnailUrl: h.assetUrl(cover),
    draft: true,
  })
  await h.db.insert(postCreators).values({ postId: id, creatorId: owner })

  return {
    id,
    cover,
    banner,
    input: {
      requestId: crypto.randomUUID(),
      postId: id,
      expectedVersion: (await h.version(id)).version,
    },
  }
}

test('publication commits rewritten media and original receipt, then resumes partial copies after a handler restart', async () => {
  await using h = await publishingFixture()
  const { id, cover, banner, input } = await seedEditorial(h)
  h.hooks.beforeCopy = async (key) => {
    if (key === banner.replace('private/', 'public/')) throw new Error('Storage interrupted')
  }

  expect((await h.call('publish_editorial', input)).body).toMatchObject(error('unavailable'))

  const [committed] = await h.db.select().from(postsTable).where(eq(postsTable.id, id))
  expect(committed).toMatchObject({
    draft: false,
    thumbnailUrl: h.assetUrl(cover.replace('private/', 'public/')),
    content: expect.stringContaining(h.assetUrl(banner.replace('private/', 'public/'))),
  })
  expect(await h.db.select().from(mcpOperations)).toHaveLength(1)
  const committedVersion = (await h.version(id)).version
  delete h.hooks.beforeCopy
  await h.restart()

  const replay = h.result((await h.call('publish_editorial', input)).body)
  expect(replay).toMatchObject({
    replayed: true,
    target: { targetId: id, state: 'published', version: committedVersion },
  })
  expect(h.objects.get(cover.replace('private/', 'public/'))).toBe('cover bytes')
  expect(h.objects.get(banner.replace('private/', 'public/'))).toBe('banner bytes')
  expect(h.copies).toHaveLength(2)
  expect((await h.version(id)).version).toBe(committedVersion)
  expect(h.result((await h.call('publish_editorial', input)).body).target).toEqual(replay.target)
  expect(h.copies).toHaveLength(2)

  const publicRead = await h.publicRead(`/api/content/posts/editorials/${id}`)
  expect(publicRead.status).toBe(200)
  const rendered = JSON.stringify(await publicRead.json())
  expect(rendered).toContain('Keep this prose.')
  expect(rendered).not.toContain('/user-content/private/')
}, 30_000)

test('storage success followed by a lost copy response is reconciled by HEAD without copying again', async () => {
  await using h = await publishingFixture()
  const { input } = await seedEditorial(h)
  h.hooks.afterCopy = async () => {
    throw new Error('Response lost after provider success')
  }

  expect((await h.call('publish_editorial', input)).body).toMatchObject(error('unavailable'))
  delete h.hooks.afterCopy
  await h.restart()
  expect(h.result((await h.call('publish_editorial', input)).body).replayed).toBe(true)
  expect(h.copies).toHaveLength(2)
  expect(await h.db.select().from(postsTable)).toHaveLength(1)
}, 30_000)

test('stale versions, foreign ownership and a changed snapshot during media preflight never copy or publish', async () => {
  await using h = await publishingFixture()
  const foreign = await seedEditorial(h, 'other')
  expect((await h.call('publish_editorial', foreign.input)).body).toMatchObject(error('not_found'))

  const { id, cover, input } = await seedEditorial(h)
  await h.db
    .update(postsTable)
    .set({ content: 'Changed before publishing' })
    .where(eq(postsTable.id, id))
  expect((await h.call('publish_editorial', input)).body).toMatchObject(error('conflict'))

  const next = {
    ...input,
    requestId: crypto.randomUUID(),
    expectedVersion: (await h.version(id)).version,
  }

  h.hooks.beforeHead = async (key) => {
    if (key !== cover) return
    delete h.hooks.beforeHead
    await h.db.update(postsTable).set({ content: 'Concurrent edit' }).where(eq(postsTable.id, id))
  }

  expect((await h.call('publish_editorial', next)).body).toMatchObject(error('conflict'))
  expect(h.copies).toEqual([])
  expect(await h.db.select().from(mcpOperations)).toEqual([])
  expect((await h.db.select().from(postsTable)).every((post) => post.draft)).toBe(true)
}, 30_000)

test('revoked authorship or publishing consent prevents recovery from exposing private bytes', async () => {
  await using h = await publishingFixture()
  const { id, input } = await seedEditorial(h)
  h.hooks.beforeCopy = async () => {
    throw new Error('Storage unavailable')
  }

  expect((await h.call('publish_editorial', input)).body).toMatchObject(error('unavailable'))
  delete h.hooks.beforeCopy
  await h.db.delete(postCreators).where(eq(postCreators.postId, id))
  expect((await h.call('publish_editorial', input)).body).toMatchObject(error('access_denied'))
  expect(h.copies).toEqual([])

  await h.db.insert(postCreators).values({ postId: id, creatorId: 'owner' })
  await h.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
  const denied = await h.call('publish_editorial', input)
  expect(denied.status === 401 || JSON.stringify(denied.body).includes('access_denied')).toBe(true)
  expect(h.copies).toEqual([])
}, 30_000)
