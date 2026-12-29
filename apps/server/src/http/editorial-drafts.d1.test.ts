import {
  CompiledEditorialPostResponse,
  DraftPostViewerPage,
  GetEditorialSummariesResponse,
} from '@gbfm/api/post'
import { eq } from 'drizzle-orm'
import { Effect, Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { session, user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import { postViewerGrants } from '@/db/post-viewer-grant.schema'
import { postCreators, postsTable } from '@/db/post.schema'
import { canViewDraftPost } from '@/lib/draft-post-authorization'
import { db, d1 } from '@/test/database'
import { createTestWebHandler } from '@/test/http-handler'

const ownerId = 'editorial-drafts-owner'

const otherId = 'editorial-drafts-other'

const adminId = 'editorial-drafts-admin'

const viewerId = 'editorial-drafts-viewer'

const publishedSlug = 'editorial-drafts-published'

const draftSlug = 'editorial-drafts-private'

const otherDraftSlug = 'editorial-drafts-other-private'

let handler: ReturnType<typeof createTestWebHandler>

const request = (path: string, token?: string, method = 'GET', payload?: Schema.Json) => {
  const headers = new Headers()
  const init: RequestInit = { method, headers }

  if (token) headers.set('authorization', `Bearer ${token}`)

  if (payload !== undefined) {
    headers.set('content-type', 'application/json')
    init.body = JSON.stringify(payload)
  }

  return handler.handler(new Request(`http://localhost${path}`, init))
}

beforeAll(async () => {
  handler = createTestWebHandler(d1)
  await db.insert(user).values(
    [ownerId, otherId, adminId, viewerId].map((id) => ({
      id,
      name: id,
      username: id,
      email: `${id}@example.test`,
      role: id === adminId ? 'admin' : id === viewerId ? 'user' : 'creator',
    })),
  )
  await db.insert(session).values(
    [ownerId, otherId, adminId, viewerId].map((id) => ({
      id: `session-${id}`,
      token: `token-${id}`,
      userId: id,
      expiresAt: new Date(Date.now() + 86_400_000),
    })),
  )
  await db.insert(postsTable).values(
    [publishedSlug, draftSlug, otherDraftSlug].map((slug, index) => ({
      id: slug,
      slug,
      title: slug,
      content: `${slug === draftSlug ? '::canvas{name="boneless"}\n\n' : ''}## Listening notes\n\n${slug} body.`,
      type: 'post' as const,
      draft: slug !== publishedSlug,
      createdAt: new Date(Date.UTC(2026, 9, 30, index)),
    })),
  )
  await db.insert(postCreators).values([
    { postId: publishedSlug, creatorId: otherId },
    { postId: draftSlug, creatorId: ownerId },
    { postId: otherDraftSlug, creatorId: otherId },
    { postId: draftSlug, creatorId: adminId },
  ])
})

afterAll(async () => handler.dispose())

describe('editorial draft reading', () => {
  test('the author sees published stories and only their own drafts in the reading list', async () => {
    const response = await request('/api/content/editorial-summaries', `token-${ownerId}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toContain('Cookie')
    expect(response.headers.get('vary')).toContain('Authorization')
    const body = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(await response.json())
    expect(body.data.map((post) => post.slug)).toEqual([draftSlug, publishedSlug])
    expect(body.data.find((post) => post.slug === draftSlug)?.draft).toBe(true)
    expect(body.pagination.total).toBe(2)
    expect(JSON.stringify(body)).not.toContain(otherDraftSlug)
  })

  test('pagination uses the same visibility policy as the returned rows', async () => {
    const response = await request(
      '/api/content/editorial-summaries?limit=1&offset=1',
      `token-${ownerId}`,
    )

    const body = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(await response.json())
    expect(body.data.map((post) => post.slug)).toEqual([publishedSlug])
    expect(body.pagination).toMatchObject({ total: 2, limit: 1, offset: 1, hasMore: false })
  })

  test('a draft renders through the normal editorial detail endpoint for its author', async () => {
    const response = await request(`/api/content/posts/editorials/${draftSlug}`, `token-${ownerId}`)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const post = Schema.decodeUnknownSync(CompiledEditorialPostResponse)(await response.json())
    expect(post.draft).toBe(true)
    expect(post.richContent?.blocks.length).toBeGreaterThan(0)
    expect(post.creators?.some((creator) => creator.id === ownerId)).toBe(true)
  })

  test('anonymous, unrelated, invalid and expired sessions cannot read a draft', async () => {
    await db.insert(session).values({
      id: 'editorial-drafts-expired',
      token: 'editorial-drafts-expired',
      userId: ownerId,
      expiresAt: new Date(Date.now() - 86_400_000),
    })

    for (const token of [
      undefined,
      `token-${otherId}`,
      'invalid-session',
      'editorial-drafts-expired',
    ]) {
      const response = await request(`/api/content/posts/editorials/${draftSlug}`, token)
      expect(response.status).toBe(404)
      expect(await response.text()).not.toContain(`${draftSlug} body`)
    }
  })

  test('anonymous listing stays published-only after an author requests the same URL', async () => {
    await request('/api/content/editorial-summaries', `token-${ownerId}`)
    const response = await request('/api/content/editorial-summaries')
    const body = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(await response.json())
    expect(body.data.map((post) => post.slug)).toEqual([publishedSlug])
    expect(body.pagination.total).toBe(1)
    expect(JSON.stringify(body)).not.toContain(draftSlug)
    expect(JSON.stringify(body)).not.toContain(otherDraftSlug)
  })

  test('admin readers see only drafts they authored, rather than every managed draft', async () => {
    const response = await request('/api/content/editorial-summaries', `token-${adminId}`)
    const body = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(await response.json())
    expect(body.data.map((post) => post.slug)).toEqual([draftSlug, publishedSlug])
    expect(
      (await request(`/api/content/posts/editorials/${otherDraftSlug}`, `token-${adminId}`)).status,
    ).toBe(404)
  })

  test('forged identity headers do not grant draft access', async () => {
    const response = await handler.handler(
      new Request(`http://localhost/api/content/posts/editorials/${draftSlug}`, {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'admin' },
      }),
    )

    expect(response.status).toBe(404)
  })

  test('revoking authorship removes reading access on the next request', async () => {
    await db.delete(postCreators).where(eq(postCreators.creatorId, adminId))
    expect(
      (await request(`/api/content/posts/editorials/${draftSlug}`, `token-${adminId}`)).status,
    ).toBe(404)
  })

  test('named viewers discover shared drafts only in their private reading list and lose access on revoke', async () => {
    const path = `/api/content/posts/${draftSlug}`
    const detail = `/api/content/posts/editorials/${draftSlug}`
    const viewers = `${path}/viewers`
    const grant = `${viewers}/${viewerId}`
    const owner = `token-${ownerId}`
    const viewer = `token-${viewerId}`
    const admin = `token-${adminId}`
    const other = `token-${otherId}`

    const policy = (id: string, actor: string) =>
      Effect.runPromise(canViewDraftPost(id, actor).pipe(Effect.provideService(Database, db)))

    expect(await policy(draftSlug, viewerId)).toBe(false)
    expect(await policy(otherDraftSlug, adminId)).toBe(true)
    expect(await policy(publishedSlug, ownerId)).toBe(false)
    expect((await request(detail, viewer)).status).toBe(404)
    expect((await request(grant, other, 'PUT')).status).toBe(404)
    expect(
      (await request(`/api/content/posts/${publishedSlug}/viewers/${viewerId}`, admin, 'PUT'))
        .status,
    ).toBe(404)
    expect((await request(grant, undefined, 'PUT')).status).toBe(401)
    expect((await request(grant, owner, 'PUT')).status).toBe(204)
    const duplicate = await request(grant, admin, 'PUT')
    expect(duplicate.status).toBe(204)
    expect(duplicate.headers.get('cache-control')).toBe('private, no-store')

    const stored = await db.select().from(postViewerGrants)
    expect(stored).toEqual([
      {
        postId: draftSlug,
        userId: viewerId,
        grantedByUserId: ownerId,
        grantedAt: expect.any(Date),
      },
    ])
    const list = await request(viewers, admin)
    expect(list.headers.get('cache-control')).toBe('private, no-store')
    const page = Schema.decodeUnknownSync(DraftPostViewerPage)(await list.json())
    expect(page).toEqual({
      viewers: [{ id: viewerId, name: viewerId, username: viewerId }],
      next: null,
    })

    expect(await policy(draftSlug, viewerId)).toBe(true)
    const response = await request(detail, viewer)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toMatch(/cookie, authorization/i)
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    const post = Schema.decodeUnknownSync(CompiledEditorialPostResponse)(await response.json())
    expect(post.richContent?.blocks.length).toBeGreaterThan(0)
    expect(post.creators?.map(({ id }) => id)).toContain(ownerId)
    expect(post.creators?.map(({ id }) => id)).not.toContain(viewerId)

    const readingList = await request('/api/content/editorial-summaries', viewer)
    expect(readingList.headers.get('cache-control')).toBe('private, no-store')
    expect(readingList.headers.get('vary')).toMatch(/cookie, authorization/i)

    const summaries = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(
      await readingList.json(),
    )

    expect(summaries.data.map((post) => post.slug)).toEqual([draftSlug, publishedSlug])
    expect(summaries.pagination.total).toBe(2)
    expect(summaries.data[0]?.draft).toBe(true)
    expect(summaries.data[0]?.canvas).toBe('boneless')

    const secondPage = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(
      await (await request('/api/content/editorial-summaries?limit=1&offset=1', viewer)).json(),
    )

    expect(secondPage.data.map((post) => post.slug)).toEqual([publishedSlug])
    expect(secondPage.pagination).toMatchObject({ total: 2, hasMore: false })

    const anonymous = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(
      await (await request('/api/content/editorial-summaries')).json(),
    )

    expect(anonymous.data.map((post) => post.slug)).toEqual([publishedSlug])

    for (const token of [other, undefined]) {
      const denied = await request(detail, token)
      expect(denied.status).toBe(404)
      expect(denied.headers.get('cache-control')).toBe('private, no-store')
      expect(await denied.text()).not.toContain(draftSlug)
    }

    for (const { method, endpoint } of [
      { method: 'GET', endpoint: viewers },
      { method: 'PUT', endpoint: grant },
      { method: 'DELETE', endpoint: grant },
    ]) {
      expect((await request(endpoint, viewer, method)).status).toBe(404)
    }

    expect((await request(`${path}/edit`, viewer)).status).toBe(401)
    expect((await request(path, viewer, 'PATCH', { draft: false })).status).toBe(401)
    expect((await request(path, viewer, 'PATCH', { title: 'Unpermitted change' })).status).toBe(401)

    for (const endpoint of [
      '/api/content/posts/editorials',
      `/api/search?q=${draftSlug}`,
      `/api/profile/${ownerId}`,
      '/rss.xml',
      '/sitemap.xml',
    ]) {
      const publicRead = await request(endpoint, viewer)
      expect(publicRead.status).toBe(200)
      expect(await publicRead.text()).not.toContain(draftSlug)
    }

    for (const endpoint of [
      path,
      `/api/resolve/${draftSlug}`,
      `/api/site-metadata/editorial/${draftSlug}`,
      `/s/editorial/${draftSlug}`,
    ]) {
      expect((await request(endpoint, viewer)).status).toBe(404)
    }

    expect((await request(grant, admin, 'DELETE')).status).toBe(204)
    expect(await policy(draftSlug, viewerId)).toBe(false)
    expect((await request(detail, viewer)).status).toBe(404)

    const revokedList = Schema.decodeUnknownSync(GetEditorialSummariesResponse)(
      await (await request('/api/content/editorial-summaries', viewer)).json(),
    )

    expect(revokedList.data.map((post) => post.slug)).toEqual([publishedSlug])
    expect(revokedList.pagination.total).toBe(1)
    expect((await request(detail, owner)).status).toBe(200)
    expect((await request(`/api/content/posts/editorials/${publishedSlug}`, viewer)).status).toBe(
      200,
    )
  })

  test('the migration cascades post and viewer deletions and retains grants when a grantor is deleted', async () => {
    const postId = 'draft-viewer-fk-post'
    const recipient = 'draft-viewer-fk-recipient'
    const grantor = 'draft-viewer-fk-grantor'
    await db
      .insert(user)
      .values([recipient, grantor].map((id) => ({ id, name: id, email: `${id}@example.test` })))
    await db.insert(postsTable).values({ id: postId, slug: postId, type: 'post', draft: true })
    await db.insert(postViewerGrants).values({
      postId,
      userId: recipient,
      grantedByUserId: grantor,
      grantedAt: new Date(),
    })

    const grants = () =>
      db.select().from(postViewerGrants).where(eq(postViewerGrants.postId, postId))

    await db.delete(user).where(eq(user.id, grantor))
    expect(await grants()).toEqual([
      expect.objectContaining({ userId: recipient, grantedByUserId: null }),
    ])
    await db.delete(user).where(eq(user.id, recipient))
    expect(await grants()).toEqual([])

    await db.insert(postViewerGrants).values({ postId, userId: viewerId, grantedAt: new Date() })
    await db.delete(postsTable).where(eq(postsTable.id, postId))
    expect(await grants()).toEqual([])
  })
})
