import { CompiledAudioResponse, GetAudioByTypeResponse } from '@gbfm/api/audio'
import { GetAllShowsResponse, GetShowEpisodesResponse } from '@gbfm/api/shows'
import { eq } from 'drizzle-orm'
import { Schema } from 'effect'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'

import { audioCreators, audioTable } from '@/db/audio.schema'
import { session, user } from '@/db/auth.schema'
import { showCreators, showsTable } from '@/db/show.schema'
import { db, d1 } from '@/test/database'
import { createTestWebHandler } from '@/test/http-handler'

import { mergeReadVaryHeader } from './handler-utils'

const ownerId = 'authorized-read-owner'

const otherId = 'authorized-read-other'

const adminId = 'authorized-read-admin'

const listenerId = 'authorized-read-listener'

const bannedId = 'authorized-read-banned'

const token = (id: string) => `token-${id}`

const request = (path: string, bearer?: string, headers?: HeadersInit) => {
  const requestHeaders = new Headers(headers)

  if (bearer) requestHeaders.set('authorization', `Bearer ${bearer}`)

  return webHandler.handler(
    new Request(`http://localhost${path}`, {
      headers: requestHeaders,
    }),
  )
}

const expectVaryTokens = (response: Response, expected: ReadonlyArray<string>) => {
  const tokens = (response.headers.get('vary') ?? '')
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter(Boolean)

  for (const token of expected) expect(tokens).toContain(token)

  expect(new Set(tokens).size).toBe(tokens.length)
}

const expectPrivateCache = (response: Response) => {
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.get('vary')).toContain('Cookie')
  expect(response.headers.get('vary')).toContain('Authorization')
}

const expectPublicVary = (response: Response) => {
  expect(response.headers.get('vary')).toContain('Cookie')
  expect(response.headers.get('vary')).toContain('Authorization')
}

const showDetailFields = Schema.Struct({
  id: Schema.String,
  slug: Schema.String,
  draft: Schema.Boolean,
})

let webHandler: ReturnType<typeof createTestWebHandler>

beforeAll(async () => {
  webHandler = createTestWebHandler(d1)

  const users = [
    { id: ownerId, name: 'Owner', email: 'owner@authorized-read.test', role: 'creator' },
    { id: otherId, name: 'Other', email: 'other@authorized-read.test', role: 'creator' },
    { id: adminId, name: 'Admin', email: 'admin@authorized-read.test', role: 'admin' },
    { id: listenerId, name: 'Listener', email: 'listener@authorized-read.test', role: 'user' },
    {
      id: bannedId,
      name: 'Banned',
      email: 'banned@authorized-read.test',
      role: 'creator',
      banned: true,
    },
  ]

  for (let offset = 0; offset < users.length; offset += 2)
    await db.insert(user).values(users.slice(offset, offset + 2))

  await db.insert(session).values(
    [ownerId, otherId, adminId, listenerId, bannedId].map((id) => ({
      id: `session-${id}`,
      token: token(id),
      userId: id,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  )

  await db.insert(showsTable).values([
    {
      id: 'authorized-public-show',
      slug: 'authorized-public-show',
      title: 'Public show',
      content: 'Public show content',
    },
    {
      id: 'authorized-owner-draft-show',
      slug: 'authorized-owner-draft-show',
      title: 'Owner draft show',
      content: 'Owner private show content',
      draft: true,
    },
    {
      id: 'authorized-other-draft-show',
      slug: 'authorized-other-draft-show',
      title: 'Other draft show',
      content: 'Other private show content',
      draft: true,
    },
  ])
  await db.insert(showCreators).values([
    { showId: 'authorized-public-show', creatorId: otherId },
    { showId: 'authorized-owner-draft-show', creatorId: ownerId },
    { showId: 'authorized-other-draft-show', creatorId: otherId },
  ])

  const audioRows: Array<typeof audioTable.$inferInsert> = [
    {
      id: 'authorized-public-by-other',
      slug: 'authorized-public-by-other',
      title: 'Public by other',
      content: 'Public content',
      type: 'mix',
      url: 'https://media.example/public-other.mp3',
    },
    {
      id: 'authorized-public-by-owner',
      slug: 'authorized-public-by-owner',
      title: 'Public by owner',
      content: 'Public content',
      type: 'mix',
      url: 'https://media.example/public-owner.mp3',
    },
    {
      id: 'authorized-owner-draft',
      slug: 'authorized-owner-draft',
      title: 'Owner draft',
      content: 'OWNER PRIVATE CONTENT',
      type: 'mix',
      url: 'https://private.example/owner-draft.mp3',
      draft: true,
    },
    {
      id: 'authorized-other-draft',
      slug: 'authorized-other-draft',
      title: 'Other draft',
      content: 'OTHER PRIVATE CONTENT',
      type: 'mix',
      url: 'https://private.example/other-draft.mp3',
      draft: true,
    },
    {
      id: 'authorized-owner-draft-episode',
      slug: 'authorized-owner-draft-episode',
      title: 'Owner draft episode',
      content: 'Owner episode content',
      type: 'mix',
      url: 'https://private.example/owner-episode.mp3',
      showId: 'authorized-owner-draft-show',
      draft: true,
    },
    {
      id: 'authorized-owner-public-episode',
      slug: 'authorized-owner-public-episode',
      title: 'Owner public episode',
      content: 'Owner public episode content',
      type: 'mix',
      url: 'https://media.example/owner-public-episode.mp3',
      showId: 'authorized-owner-draft-show',
    },
    {
      id: 'authorized-public-episode',
      slug: 'authorized-public-episode',
      title: 'Public episode',
      content: 'Public episode content',
      type: 'mix',
      url: 'https://media.example/public-episode.mp3',
      showId: 'authorized-public-show',
    },
    {
      id: 'authorized-other-draft-episode',
      slug: 'authorized-other-draft-episode',
      title: 'Other draft episode',
      content: 'Other private episode content',
      type: 'mix',
      url: 'https://private.example/other-episode.mp3',
      showId: 'authorized-public-show',
      draft: true,
    },
    {
      id: 'authorized-banned-draft',
      slug: 'authorized-banned-draft',
      title: 'Banned draft',
      content: 'BANNED PRIVATE CONTENT',
      type: 'mix',
      url: 'https://private.example/banned-draft.mp3',
      draft: true,
    },
  ]

  for (let offset = 0; offset < audioRows.length; offset += 4)
    await db.insert(audioTable).values(audioRows.slice(offset, offset + 4))

  await db.insert(audioCreators).values([
    { audioId: 'authorized-public-by-other', creatorId: otherId },
    { audioId: 'authorized-public-by-owner', creatorId: ownerId },
    { audioId: 'authorized-owner-draft', creatorId: ownerId },
    { audioId: 'authorized-other-draft', creatorId: otherId },
    { audioId: 'authorized-owner-draft-episode', creatorId: ownerId },
    { audioId: 'authorized-owner-public-episode', creatorId: ownerId },
    { audioId: 'authorized-public-episode', creatorId: otherId },
    { audioId: 'authorized-other-draft-episode', creatorId: otherId },
    { audioId: 'authorized-banned-draft', creatorId: bannedId },
  ])
})

afterAll(async () => webHandler.dispose())

describe('authorized unpublished audio and show reads', () => {
  test('anonymous listing, detail and episodes stay published-only with public cacheability', async () => {
    const audioListResponse = await request('/api/content/audio/mix?limit=100&offset=0')
    expect(audioListResponse.status).toBe(200)
    expect(audioListResponse.headers.get('cache-control')).toBe(
      'public, max-age=60, stale-while-revalidate=300',
    )
    expectPublicVary(audioListResponse)

    const audioList = Schema.decodeUnknownSync(GetAudioByTypeResponse)(
      await audioListResponse.json(),
    )

    expect(audioList.data.map(({ id }) => id).sort()).toEqual([
      'authorized-owner-public-episode',
      'authorized-public-by-other',
      'authorized-public-by-owner',
      'authorized-public-episode',
    ])
    expect(JSON.stringify(audioList)).not.toMatch(
      /"id":"authorized-(?:owner|other)-draft"|PRIVATE CONTENT|private\.example/,
    )

    const audioDetailResponse = await request('/api/content/audio/mix/authorized-public-by-other')
    expect(audioDetailResponse.status).toBe(200)
    expect(audioDetailResponse.headers.get('cache-control')).toBeNull()
    expectPublicVary(audioDetailResponse)
    expect(
      Schema.decodeUnknownSync(CompiledAudioResponse)(await audioDetailResponse.json()).draft,
    ).toBe(false)

    for (const hiddenPath of [
      '/api/content/audio/mix/authorized-owner-draft',
      '/api/content/audio/mix/authorized-other-draft',
      '/api/content/audio/mix/authorized-banned-draft',
    ]) {
      const response = await request(hiddenPath)
      expect(response.status).toBe(404)
      expect(await response.text()).not.toMatch(/PRIVATE CONTENT|private\.example/)
    }

    const showsResponse = await request('/api/shows?limit=100&offset=0')
    expect(showsResponse.status).toBe(200)
    expect(showsResponse.headers.get('cache-control')).toBeNull()
    expectPublicVary(showsResponse)
    const shows = Schema.decodeUnknownSync(GetAllShowsResponse)(await showsResponse.json())
    expect(shows.data.map(({ id }) => id)).toEqual(['authorized-public-show'])
    expect(JSON.stringify(shows)).not.toMatch(
      /Owner private show content|Other private show content/,
    )

    const showDetailResponse = await request('/api/shows/authorized-public-show')
    expect(showDetailResponse.status).toBe(200)
    expect(showDetailResponse.headers.get('cache-control')).toBeNull()
    expectPublicVary(showDetailResponse)
    expect(Schema.decodeUnknownSync(showDetailFields)(await showDetailResponse.json()).draft).toBe(
      false,
    )

    const episodesResponse = await request(
      '/api/shows/authorized-public-show/episodes?limit=100&offset=0',
    )

    expect(episodesResponse.status).toBe(200)
    expect(episodesResponse.headers.get('cache-control')).toBeNull()
    expectPublicVary(episodesResponse)

    const episodes = Schema.decodeUnknownSync(GetShowEpisodesResponse)(
      await episodesResponse.json(),
    )

    expect(episodes.data.map(({ id }) => id)).toEqual(['authorized-public-episode'])

    for (const hiddenPath of [
      '/api/shows/authorized-owner-draft-show',
      '/api/shows/authorized-other-draft-show',
      '/api/shows/authorized-owner-draft-show/episodes?limit=100&offset=0',
    ]) {
      expect((await request(hiddenPath)).status).toBe(404)
    }
  })

  test('owner and admin see authorized drafts with private cache headers while another creator sees only public data', async () => {
    const ownerAudioListResponse = await request(
      '/api/content/audio/mix?limit=100&offset=0',
      token(ownerId),
    )

    expect(ownerAudioListResponse.status).toBe(200)
    expectPrivateCache(ownerAudioListResponse)

    const ownerAudioList = Schema.decodeUnknownSync(GetAudioByTypeResponse)(
      await ownerAudioListResponse.json(),
    )

    expect(ownerAudioList.data.map(({ id }) => id).sort()).toEqual([
      'authorized-owner-draft',
      'authorized-owner-draft-episode',
      'authorized-owner-public-episode',
      'authorized-public-by-other',
      'authorized-public-by-owner',
      'authorized-public-episode',
    ])
    expect(ownerAudioList.data.find(({ id }) => id === 'authorized-owner-draft')?.draft).toBe(true)

    const ownerDraftDetailResponse = await request(
      '/api/content/audio/mix/authorized-owner-draft',
      token(ownerId),
    )

    expect(ownerDraftDetailResponse.status).toBe(200)
    expectPrivateCache(ownerDraftDetailResponse)

    const ownerDraftDetail = Schema.decodeUnknownSync(CompiledAudioResponse)(
      await ownerDraftDetailResponse.json(),
    )

    expect(ownerDraftDetail).toMatchObject({
      id: 'authorized-owner-draft',
      draft: true,
      content: 'OWNER PRIVATE CONTENT',
    })

    const otherAudioListResponse = await request(
      '/api/content/audio/mix?limit=100&offset=0',
      token(otherId),
    )

    expectPrivateCache(otherAudioListResponse)

    const otherAudioList = Schema.decodeUnknownSync(GetAudioByTypeResponse)(
      await otherAudioListResponse.json(),
    )

    expect(otherAudioList.data.map(({ id }) => id)).not.toContain('authorized-owner-draft')
    expect(otherAudioList.data.map(({ id }) => id)).toContain('authorized-other-draft')
    expect(
      (await request('/api/content/audio/mix/authorized-owner-draft', token(otherId))).status,
    ).toBe(404)

    const adminAudioListResponse = await request(
      '/api/content/audio/mix?limit=100&offset=0',
      token(adminId),
    )

    expectPrivateCache(adminAudioListResponse)

    const adminAudioList = Schema.decodeUnknownSync(GetAudioByTypeResponse)(
      await adminAudioListResponse.json(),
    )

    expect(adminAudioList.data.map(({ id }) => id).sort()).toEqual([
      'authorized-banned-draft',
      'authorized-other-draft',
      'authorized-other-draft-episode',
      'authorized-owner-draft',
      'authorized-owner-draft-episode',
      'authorized-owner-public-episode',
      'authorized-public-by-other',
      'authorized-public-by-owner',
      'authorized-public-episode',
    ])

    const ownerShowsResponse = await request('/api/shows?limit=100&offset=0', token(ownerId))
    expectPrivateCache(ownerShowsResponse)

    const ownerShows = Schema.decodeUnknownSync(GetAllShowsResponse)(
      await ownerShowsResponse.json(),
    )

    expect(ownerShows.data.map(({ id }) => id).sort()).toEqual([
      'authorized-owner-draft-show',
      'authorized-public-show',
    ])
    expect(ownerShows.data.find(({ id }) => id === 'authorized-owner-draft-show')?.draft).toBe(true)

    const ownerShowResponse = await request(
      '/api/shows/authorized-owner-draft-show',
      token(ownerId),
    )

    expect(ownerShowResponse.status).toBe(200)
    expectPrivateCache(ownerShowResponse)
    expect(
      Schema.decodeUnknownSync(showDetailFields)(await ownerShowResponse.json()),
    ).toMatchObject({
      id: 'authorized-owner-draft-show',
      draft: true,
    })

    const ownerEpisodesResponse = await request(
      '/api/shows/authorized-owner-draft-show/episodes?limit=100&offset=0',
      token(ownerId),
    )

    expect(ownerEpisodesResponse.status).toBe(200)
    expectPrivateCache(ownerEpisodesResponse)

    const ownerEpisodes = Schema.decodeUnknownSync(GetShowEpisodesResponse)(
      await ownerEpisodesResponse.json(),
    )

    expect(ownerEpisodes.data.map(({ id }) => id).sort()).toEqual([
      'authorized-owner-draft-episode',
      'authorized-owner-public-episode',
    ])

    expect((await request('/api/shows/authorized-other-draft-show', token(ownerId))).status).toBe(
      404,
    )
    expect(
      (
        await request(
          '/api/shows/authorized-owner-draft-show/episodes?limit=100&offset=0',
          token(otherId),
        )
      ).status,
    ).toBe(404)
    expect((await request('/api/shows/authorized-public-show', token(otherId))).status).toBe(200)

    const adminShowsResponse = await request('/api/shows?limit=100&offset=0', token(adminId))
    expectPrivateCache(adminShowsResponse)

    const adminShows = Schema.decodeUnknownSync(GetAllShowsResponse)(
      await adminShowsResponse.json(),
    )

    expect(adminShows.data.map(({ id }) => id).sort()).toEqual([
      'authorized-other-draft-show',
      'authorized-owner-draft-show',
      'authorized-public-show',
    ])
    expect((await request('/api/shows/authorized-other-draft-show', token(adminId))).status).toBe(
      200,
    )

    const publicShowEpisodes = await request(
      '/api/shows/authorized-public-show/episodes?limit=100&offset=0',
      token(otherId),
    )

    expect(publicShowEpisodes.status).toBe(200)
    expectPrivateCache(publicShowEpisodes)
    expect(
      Schema.decodeUnknownSync(GetShowEpisodesResponse)(await publicShowEpisodes.json())
        .data.map(({ id }) => id)
        .sort(),
    ).toEqual(['authorized-other-draft-episode', 'authorized-public-episode'])

    const adminPublicShowEpisodes = await request(
      '/api/shows/authorized-public-show/episodes?limit=100&offset=0',
      token(adminId),
    )

    expectPrivateCache(adminPublicShowEpisodes)
    expect(
      Schema.decodeUnknownSync(GetShowEpisodesResponse)(await adminPublicShowEpisodes.json())
        .data.map(({ id }) => id)
        .sort(),
    ).toEqual(['authorized-other-draft-episode', 'authorized-public-episode'])
  })

  test('listener, forged, missing, revoked and banned credentials never grant drafts and still avoid shared caching', async () => {
    for (const credential of [
      token(listenerId),
      token(bannedId),
      'missing-token',
      'forged-token',
    ]) {
      const audioResponse = await request('/api/content/audio/mix?limit=100&offset=0', credential)
      expect(audioResponse.status).toBe(200)
      expectPrivateCache(audioResponse)
      const audioList = Schema.decodeUnknownSync(GetAudioByTypeResponse)(await audioResponse.json())
      expect(audioList.data.map(({ id }) => id).sort()).toEqual([
        'authorized-owner-public-episode',
        'authorized-public-by-other',
        'authorized-public-by-owner',
        'authorized-public-episode',
      ])

      const draftResponse = await request(
        '/api/content/audio/mix/authorized-owner-draft',
        credential,
      )

      expect(draftResponse.status).toBe(404)
      expect(await draftResponse.text()).not.toMatch(/OWNER PRIVATE CONTENT|private\.example/)

      const showsResponse = await request('/api/shows?limit=100&offset=0', credential)
      expect(showsResponse.status).toBe(200)
      expectPrivateCache(showsResponse)
      const shows = Schema.decodeUnknownSync(GetAllShowsResponse)(await showsResponse.json())
      expect(shows.data.map(({ id }) => id)).toEqual(['authorized-public-show'])

      const hiddenShowResponse = await request('/api/shows/authorized-owner-draft-show', credential)

      expect(hiddenShowResponse.status).toBe(404)
      expectPrivateCache(hiddenShowResponse)

      const hiddenEpisodesResponse = await request(
        '/api/shows/authorized-owner-draft-show/episodes?limit=100&offset=0',
        credential,
      )

      expect(hiddenEpisodesResponse.status).toBe(404)
      expectPrivateCache(hiddenEpisodesResponse)
    }

    const revokedToken = 'revoked-session-token'
    await db.insert(session).values({
      id: 'authorized-readable-revoked-session',
      token: revokedToken,
      userId: ownerId,
      expiresAt: new Date(Date.now() + 86_400_000),
      createdAt: new Date(),
      updatedAt: new Date(),
    })

    const beforeRevoke = await request(
      '/api/content/audio/mix/authorized-owner-draft',
      revokedToken,
    )

    expect(beforeRevoke.status).toBe(200)
    expectPrivateCache(beforeRevoke)

    await db.delete(session).where(eq(session.token, revokedToken))
    const afterRevoke = await request('/api/content/audio/mix/authorized-owner-draft', revokedToken)
    expect(afterRevoke.status).toBe(404)
    expectPrivateCache(afterRevoke)

    const forgedHeaders = await webHandler.handler(
      new Request('http://localhost/api/content/audio/mix/authorized-owner-draft', {
        headers: { 'x-user-id': ownerId, 'x-user-role': 'admin' },
      }),
    )

    expect(forgedHeaders.status).toBe(404)
  })

  test('legacy manage/edit reads keep ownership scoping and private cache headers', async () => {
    const ownerManageResponse = await request(
      '/api/content/audio/mix/manage?limit=100&offset=0',
      token(ownerId),
    )

    expect(ownerManageResponse.status).toBe(200)
    expectPrivateCache(ownerManageResponse)

    const ownerManage = Schema.decodeUnknownSync(GetAudioByTypeResponse)(
      await ownerManageResponse.json(),
    )

    expect(ownerManage.data.map(({ id }) => id).sort()).toEqual([
      'authorized-owner-draft',
      'authorized-owner-draft-episode',
      'authorized-owner-public-episode',
      'authorized-public-by-owner',
    ])
    expect(ownerManage.data.map(({ id }) => id)).not.toContain('authorized-public-by-other')

    const ownerShowManageResponse = await request(
      '/api/shows/manage?limit=100&offset=0',
      token(ownerId),
    )

    expect(ownerShowManageResponse.status).toBe(200)
    expectPrivateCache(ownerShowManageResponse)

    const ownerShowManage = Schema.decodeUnknownSync(GetAllShowsResponse)(
      await ownerShowManageResponse.json(),
    )

    expect(ownerShowManage.data.map(({ id }) => id)).toEqual(['authorized-owner-draft-show'])

    const editDetailResponse = await request(
      '/api/content/audio/mix/authorized-owner-draft/edit',
      token(ownerId),
    )

    expect(editDetailResponse.status).toBe(200)
    expectPrivateCache(editDetailResponse)

    const editShowResponse = await request(
      '/api/shows/authorized-owner-draft-show/edit',
      token(ownerId),
    )

    expect(editShowResponse.status).toBe(200)
    expectPrivateCache(editShowResponse)
  })

  test('read cache headers preserve CORS Origin and existing Vary tokens without duplicates', async () => {
    const origin = 'https://goosebumps.fm'

    const publicAudioList = await request('/api/content/audio/mix?limit=100&offset=0', undefined, {
      origin,
    })

    expect(publicAudioList.status).toBe(200)
    expect(publicAudioList.headers.get('access-control-allow-origin')).toBe(origin)
    expect(publicAudioList.headers.get('cache-control')).toBe(
      'public, max-age=60, stale-while-revalidate=300',
    )
    expectVaryTokens(publicAudioList, ['origin', 'cookie', 'authorization'])

    const ownerAudioList = await request(
      '/api/content/audio/mix?limit=100&offset=0',
      token(ownerId),
      { origin },
    )

    expect(ownerAudioList.status).toBe(200)
    expect(ownerAudioList.headers.get('access-control-allow-origin')).toBe(origin)
    expectPrivateCache(ownerAudioList)
    expectVaryTokens(ownerAudioList, ['origin', 'cookie', 'authorization'])

    const ownerShows = await request('/api/shows?limit=100&offset=0', token(ownerId), { origin })
    expect(ownerShows.status).toBe(200)
    expect(ownerShows.headers.get('access-control-allow-origin')).toBe(origin)
    expectPrivateCache(ownerShows)
    expectVaryTokens(ownerShows, ['origin', 'cookie', 'authorization'])

    const ownerShow = await request('/api/shows/authorized-owner-draft-show', token(ownerId), {
      origin,
    })

    expect(ownerShow.status).toBe(200)
    expectPrivateCache(ownerShow)
    expectVaryTokens(ownerShow, ['origin', 'cookie', 'authorization'])

    const ownerShowPage = await request(
      '/api/shows/authorized-owner-draft-show/page',
      token(ownerId),
      { origin },
    )

    expect(ownerShowPage.status).toBe(200)
    expectPrivateCache(ownerShowPage)
    expectVaryTokens(ownerShowPage, ['origin', 'cookie', 'authorization'])

    const ownerAudioPage = await request(
      '/api/content/audio/mix/authorized-owner-draft/page',
      token(ownerId),
      { origin },
    )

    expect(ownerAudioPage.status).toBe(200)
    expectPrivateCache(ownerAudioPage)
    expectVaryTokens(ownerAudioPage, ['origin', 'cookie', 'authorization'])

    expect(mergeReadVaryHeader(undefined)).toBe('Cookie, Authorization')
    expect(mergeReadVaryHeader('Origin, cookie, AUTHORIZATION, origin')).toBe(
      'Origin, cookie, AUTHORIZATION',
    )
    expect(mergeReadVaryHeader('*')).toBe('*')
    expect(mergeReadVaryHeader('Origin, cookie, AUTHORIZATION, origin, *')).toBe('*')
  })

  test('page detail endpoints keep private caching and expose draft state to authorized readers only', async () => {
    const ownerPage = await request('/api/shows/authorized-owner-draft-show/page', token(ownerId))
    expect(ownerPage.status).toBe(200)
    expect(ownerPage.headers.get('cache-control')).toBe('private, no-store')
    expectPublicVary(ownerPage)
    expect(await ownerPage.text()).toContain('Owner draft show')

    const otherPage = await request('/api/shows/authorized-owner-draft-show/page', token(otherId))
    expect(otherPage.status).toBe(200)
    expect(await otherPage.text()).toContain('NotFound')

    const audioPage = await request(
      '/api/content/audio/mix/authorized-owner-draft/page',
      token(ownerId),
    )

    expect(audioPage.status).toBe(200)
    expect(audioPage.headers.get('cache-control')).toBe('private, no-store')
    expectPublicVary(audioPage)
    expect(await audioPage.text()).toContain('OWNER PRIVATE CONTENT')

    const bannedAudioPage = await request(
      '/api/content/audio/mix/authorized-owner-draft/page',
      token(bannedId),
    )

    expect(bannedAudioPage.status).toBe(200)
    expect(bannedAudioPage.headers.get('cache-control')).toBe('private, no-store')
    expect(await bannedAudioPage.text()).toContain('NotFound')

    const bannedShowPage = await request(
      '/api/shows/authorized-owner-draft-show/page',
      token(bannedId),
    )

    expect(bannedShowPage.status).toBe(200)
    expect(bannedShowPage.headers.get('cache-control')).toBe('private, no-store')
    expect(await bannedShowPage.text()).toContain('NotFound')
  })
})
