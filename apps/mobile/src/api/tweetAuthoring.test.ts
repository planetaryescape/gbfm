import { Api } from '@gbfm/api/api'
import { PostResponse } from '@gbfm/api/post'
import { Effect, Redacted } from 'effect'
import { HttpClient, HttpClientResponse, HttpClientError } from 'effect/http'
import { HttpApiClient, HttpApiError } from 'effect/http-api'
import { expect, test } from 'vitest'

import { emptyTweetDraft } from '@/tweets/draft'

import {
  loadTweetForEdit,
  publishReply,
  saveTweet,
  type AuthoringConnection,
  TweetAuthoringFailed,
  TweetAuthoringUncertain,
} from './tweetAuthoring'
import { loadTweetDraftsWith } from './tweetDrafts'

const post = PostResponse.make({
  id: 'saved-id',
  title: 'A record',
  description: null,
  thumbnailUrl: null,
  slug: 'mobile-fixed-id',
  content: null,
  draft: false,
  tags: [],
  type: 'micro',
  musicEntityType: null,
  musicEntityId: null,
  parentPostId: null,
  rootPostId: null,
  depth: 0,
  quotedPostId: null,
  createdAt: '2026-10-30T00:00:00Z',
  updatedAt: '2026-10-30T00:00:00Z',
})

const fixture = (respond: (method: string, path: string) => Response) => {
  const requests: Array<{
    readonly method: string
    readonly path: string
    readonly authorization: string | undefined
  }> = []

  const httpClient = HttpClient.make((request, url) => {
    requests.push({
      method: request.method,
      path: url.pathname,
      authorization: request.headers.authorization,
    })

    return Effect.succeed(
      HttpClientResponse.fromWeb(request, respond(request.method, url.pathname)),
    )
  })

  const connection: AuthoringConnection = {
    httpClient,
    baseUrl: 'https://fixture.test',
    sessionToken: Redacted.make('fixture-token'),
  }

  return { connection, requests }
}

const draft = { ...emptyTweetDraft('fixed-id'), text: 'A record' }

const compiled = { ...post, compiledContent: '' }

test('remote draft discovery filters to owned private tweets and advances by raw page length', async () => {
  const own = {
    ...compiled,
    draft: true,
    creators: [{ id: 'owner', name: 'Fixture', username: null, image: null }],
    thumbnailUrl: 'https://private.example.test/image',
  }

  const server = fixture(() =>
    Response.json({
      data: [
        own,
        { ...own, id: 'other', creators: [] },
        { ...own, id: 'public', draft: false },
        { ...own, id: 'editorial', type: 'post' },
      ],
      pagination: { total: 20, limit: 30, offset: 12, hasMore: true },
    }),
  )

  const result = await Effect.runPromise(
    HttpApiClient.group(Api, {
      group: 'post',
      baseUrl: server.connection.baseUrl,
      httpClient: server.connection.httpClient,
    }).pipe(Effect.flatMap((client) => loadTweetDraftsWith(client, 'owner', 12))),
  )

  expect(result).toEqual({
    items: [{ id: post.id, slug: post.slug, title: 'A record' }],
    nextOffset: 16,
  })
  expect(server.requests.map(({ path }) => path)).toEqual(['/api/content/posts/manage'])
})

test.each([true, false])(
  'remote editing hydrates public music only, private preview=%s',
  async (privatePreview) => {
    const attached = {
      ...compiled,
      musicEntityType: 'album',
      musicEntityId: 'record',
      music: {
        entity: {
          id: 'record',
          type: 'album',
          title: 'Record title',
          artistNames: [],
          coverImageUrl: 'https://public.example.test/cover',
        },
        links: [],
      },
    }

    const server = fixture((_method, path) =>
      Response.json(
        path.endsWith('/edit')
          ? { ...attached, draft: privatePreview }
          : { post: attached, root: attached, replies: [], quote: null },
      ),
    )

    const result = await Effect.runPromise(loadTweetForEdit(server.connection, post.slug))
    expect(result.published).toBe(!privatePreview)
    expect(result.draft.music).toEqual({
      entityType: 'album',
      entityId: 'record',
      title: privatePreview ? 'Attached music' : 'Record title',
      url: null,
      coverImageUrl: privatePreview ? null : 'https://public.example.test/cover',
    })
    expect(server.requests).toEqual([
      {
        method: 'GET',
        path: `/api/content/posts/${post.slug}/edit`,
        authorization: 'Bearer fixture-token',
      },
      ...(!privatePreview
        ? [
            {
              method: 'GET',
              path: `/api/content/posts/micro/${post.slug}/screen`,
              authorization: 'Bearer fixture-token',
            },
          ]
        : []),
    ])
  },
)

test('creates a tweet through the parsed API contract with bearer authentication', async () => {
  const server = fixture(() => Response.json(post))
  expect(await Effect.runPromise(saveTweet(server.connection, draft, true))).toEqual(post)
  expect(server.requests).toEqual([
    { method: 'POST', path: '/api/content/post', authorization: 'Bearer fixture-token' },
  ])
})

test('updates an existing private account draft rather than creating another post', async () => {
  const server = fixture(() => Response.json(compiled))
  await Effect.runPromise(saveTweet(server.connection, { ...draft, remote: true }, true))
  expect(server.requests.map(({ method, path }) => [method, path])).toEqual([
    ['PATCH', '/api/content/posts/mobile-fixed-id'],
  ])
})

test('retry after an uncertain save checks edit access then updates the same slug', async () => {
  const server = fixture((method) =>
    method === 'POST'
      ? Response.json(new HttpApiError.Conflict(), { status: 409 })
      : Response.json(compiled),
  )

  await Effect.runPromise(saveTweet(server.connection, draft, true))
  expect(server.requests.map(({ method, path }) => [method, path])).toEqual([
    ['POST', '/api/content/post'],
    ['GET', '/api/content/posts/mobile-fixed-id/edit'],
    ['PATCH', '/api/content/posts/mobile-fixed-id'],
  ])
})

test('permission failures are visible and do not retry the create', async () => {
  const server = fixture(() => Response.json(new HttpApiError.Forbidden(), { status: 403 }))

  const message = await Effect.runPromise(
    saveTweet(server.connection, draft, true).pipe(
      Effect.match({ onSuccess: () => '', onFailure: (error) => error.message }),
    ),
  )

  expect(message).toContain('permission')
  expect(server.requests).toHaveLength(1)
})

test('a slug conflict never updates a post without passing the authenticated edit check', async () => {
  const server = fixture((method) =>
    method === 'POST'
      ? Response.json(new HttpApiError.Conflict(), { status: 409 })
      : Response.json(new HttpApiError.Unauthorized(), { status: 401 }),
  )

  expect(
    await Effect.runPromise(saveTweet(server.connection, draft, true).pipe(Effect.isFailure)),
  ).toBe(true)
  expect(server.requests.map(({ method }) => method)).toEqual(['POST', 'GET'])
})

test('invalid and empty tweets do not reach the network', async () => {
  const server = fixture(() => Response.json(post))
  expect(
    await Effect.runPromise(
      saveTweet(server.connection, emptyTweetDraft('id'), true).pipe(Effect.isFailure),
    ),
  ).toBe(true)
  expect(server.requests).toEqual([])
})

test('malformed success payloads and transport failures remain typed failures', async () => {
  const malformed = fixture(() => Response.json({ slug: 'missing-fields' }))
  expect(
    await Effect.runPromise(saveTweet(malformed.connection, draft, true).pipe(Effect.isFailure)),
  ).toBe(true)
  const unavailable = fixture(() => new Response(null, { status: 503 }))
  expect(
    await Effect.runPromise(saveTweet(unavailable.connection, draft, true).pipe(Effect.isFailure)),
  ).toBe(true)
})

test('typed refusals remain definitive while transport and malformed success remain uncertain', async () => {
  for (const refused of [
    new HttpApiError.Unauthorized(),
    new HttpApiError.Forbidden(),
    new HttpApiError.BadRequest(),
    new HttpApiError.NotFound(),
  ]) {
    const status =
      refused instanceof HttpApiError.Unauthorized
        ? 401
        : refused instanceof HttpApiError.Forbidden
          ? 403
          : refused instanceof HttpApiError.NotFound
            ? 404
            : 400

    const server = fixture(() => Response.json(refused, { status }))

    const error = await Effect.runPromise(
      publishReply(server.connection, 'parent', draft).pipe(Effect.flip),
    )

    expect(error).toBeInstanceOf(TweetAuthoringFailed)
  }

  const malformed = fixture(() => Response.json({ slug: 'already-created' }))
  expect(
    await Effect.runPromise(publishReply(malformed.connection, 'parent', draft).pipe(Effect.flip)),
  ).toBeInstanceOf(TweetAuthoringUncertain)

  const connection = {
    ...malformed.connection,
    httpClient: HttpClient.make((request) =>
      Effect.fail(
        new HttpClientError.HttpClientError({
          reason: new HttpClientError.TransportError({ request }),
        }),
      ),
    ),
  }

  expect(
    await Effect.runPromise(publishReply(connection, 'parent', draft).pipe(Effect.flip)),
  ).toBeInstanceOf(TweetAuthoringUncertain)

  const failedServer = fixture(() =>
    Response.json(new HttpApiError.InternalServerError(), { status: 500 }),
  )

  expect(
    await Effect.runPromise(
      publishReply(failedServer.connection, 'parent', draft).pipe(Effect.flip),
    ),
  ).toBeInstanceOf(TweetAuthoringUncertain)
})

test('reply retries are independent creates, not slug-conflict recovery', async () => {
  const server = fixture(() => Response.json(compiled))
  await Effect.runPromise(publishReply(server.connection, 'parent', draft))
  await Effect.runPromise(publishReply(server.connection, 'parent', draft))
  expect(server.requests.map(({ method, path }) => [method, path])).toEqual([
    ['POST', '/api/content/posts/micro/parent/replies'],
    ['POST', '/api/content/posts/micro/parent/replies'],
  ])
})

test('reply conflict is a failure without an automatic retry', async () => {
  const server = fixture(() => Response.json(new HttpApiError.Conflict(), { status: 409 }))
  expect(
    await Effect.runPromise(
      publishReply(server.connection, 'parent', draft).pipe(Effect.isFailure),
    ),
  ).toBe(true)
  expect(server.requests).toHaveLength(1)
})

test('edit restore retains the slug, account-draft status and tags in composer text', async () => {
  const server = fixture(() =>
    Response.json({ ...compiled, draft: true, tags: ['jazz'], content: 'Notes' }),
  )

  const loaded = await Effect.runPromise(loadTweetForEdit(server.connection, draft.slug))
  expect(loaded.draft).toEqual({ ...draft, text: 'A record\n\nNotes\n\n#jazz', remote: true })
  expect(loaded.published).toBe(false)
  expect(loaded.tags).toEqual(['jazz'])
  expect(server.requests.map(({ method, path }) => [method, path])).toEqual([
    ['GET', `/api/content/posts/${draft.slug}/edit`],
  ])
})
