import { PRIVATE_CANVAS_PREFIX } from '@gbfm/core/media-preview'
import { parseRichContent } from '@gbfm/rich-content/source'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { HttpRouter, type HttpServerRequest, HttpServerResponse } from 'effect/http'
import { HttpApiError } from 'effect/http-api'

import { Database } from '@/db/layer'
import { postsTable } from '@/db/post.schema'
import { getOptionalActor } from '@/http/handler-utils'
import { draftPostReader } from '@/lib/draft-post-authorization'
import { ConfigService } from '@/services/config.service'
import { ObjectStoreClient, type ObjectByteRange } from '@/services/storage/object-store-client'

const privateHeaders = {
  'cache-control': 'private, no-store',
  vary: 'Cookie, Authorization',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
}

const notFound = HttpServerResponse.empty({ status: 404, headers: privateHeaders })

const unavailable = () => new HttpApiError.ServiceUnavailable()

const assetType = (path: string) => {
  if (path === 'peaks.json' || path === 'presentation.json') return 'application/json'

  if (/^art\/[a-z0-9][a-z0-9-]{0,79}\.jpg$/.test(path)) return 'image/jpeg'

  if (/^audio\/[a-z0-9][a-z0-9-]{0,79}\.mp3$/.test(path)) return 'audio/mpeg'

  if (/^stems\/[a-z0-9][a-z0-9-]{0,79}\/(?:drums|bass|vocals|other)\.mp3$/.test(path))
    return 'audio/mpeg'

  return undefined
}

const byteRange = (start: string, end: string, size: number): ObjectByteRange | null => {
  if (size === 0) return null

  if (!start) {
    const length = Math.min(Number(end), size)

    return length > 0 ? { offset: size - length, length } : null
  }

  const offset = Number(start)
  const last = end ? Math.min(Number(end), size - 1) : size - 1

  return offset <= last ? { offset, length: last - offset + 1 } : null
}

const serveCanvasAsset = Effect.fn('canvas.serveAsset')(
  function* (request: HttpServerRequest.HttpServerRequest) {
    const { slug } = yield* HttpRouter.params
    const pathname = new URL(request.originalUrl, 'http://localhost').pathname
    const path = /^\/api\/content\/posts\/[^/]+\/canvas\/(.+)$/.exec(pathname)?.[1]
    const mime = path && assetType(path)

    if (!slug || !path || !mime) return notFound

    const actor = yield* getOptionalActor

    if (!actor) return notFound

    const db = yield* Database

    const post = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: postsTable.id, content: postsTable.content })
          .from(postsTable)
          .where(
            and(
              eq(postsTable.slug, slug),
              eq(postsTable.type, 'post'),
              draftPostReader(db, actor.userId),
            ),
          )
          .get(),
      catch: unavailable,
    })

    if (!post?.content) return notFound
    const { canvas } = parseRichContent(post.content).document

    if (canvas !== 'boneless') return notFound

    const key = `${PRIVATE_CANVAS_PREFIX}${canvas}/${path}`
    const store = yield* ObjectStoreClient
    const config = yield* ConfigService
    const bucket = config.buckets.userContent
    const head = request.method === 'HEAD'

    const requested =
      head || request.headers['if-range']
        ? null
        : /^bytes=(\d*)-(\d*)$/i.exec(request.headers.range ?? '')

    const headers = new Headers({
      ...privateHeaders,
      'content-type': mime,
      'accept-ranges': 'bytes',
    })

    let range: ObjectByteRange | undefined
    let size: number | undefined
    const first = requested?.[1] ?? ''
    const last = requested?.[2] ?? ''

    if (head || first || last) {
      const object = yield* Effect.tryPromise({
        try: () => store.headObject(bucket, key),
        catch: unavailable,
      })

      if (object?.metadata['post-id'] !== post.id) return notFound

      size = object.size

      if (head) {
        headers.set('content-length', String(size))

        return HttpServerResponse.empty({ status: 200, headers })
      }

      const selection = byteRange(first, last, size)

      if (!selection) {
        return HttpServerResponse.empty({
          status: 416,
          headers: { ...privateHeaders, 'content-range': `bytes */${size}` },
        })
      }

      range = selection
    }

    const readObject = store.readObject

    if (!readObject) return yield* unavailable()

    const object = yield* Effect.tryPromise({
      try: () => readObject(bucket, key, range),
      catch: unavailable,
    })

    if (!object) return notFound

    if (object.metadata['post-id'] !== post.id || (size !== undefined && object.size !== size)) {
      yield* Effect.tryPromise({ try: () => object.body.cancel(), catch: unavailable }).pipe(
        Effect.ignore,
      )

      return notFound
    }

    const length = range?.length ?? object.size
    headers.set('content-length', String(length))

    if (range)
      headers.set(
        'content-range',
        `bytes ${range.offset}-${range.offset + length - 1}/${object.size}`,
      )

    return HttpServerResponse.raw(object.body, { status: range ? 206 : 200, headers })
  },
  Effect.catchTag('ServiceUnavailable', () =>
    Effect.succeed(HttpServerResponse.empty({ status: 503, headers: privateHeaders })),
  ),
)

export const CanvasMediaRoutesLive = HttpRouter.add(
  'GET',
  '/api/content/posts/:slug/canvas/*',
  serveCanvasAsset,
)
