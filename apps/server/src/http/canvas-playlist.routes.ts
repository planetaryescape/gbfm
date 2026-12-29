import { parseRichContent } from '@gbfm/rich-content/source'
import { and, eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { HttpApiError } from 'effect/http-api'

import { Database } from '@/db/layer'
import { postsTable } from '@/db/post.schema'
import { getOptionalActor } from '@/http/handler-utils'
import { draftPostReader } from '@/lib/draft-post-authorization'
import { CanvasPlaylistBinding } from '@/services/canvas-playlist-binding'
import { getCanvasPlaylistSnapshot } from '@/services/music-entity/canvas-playlist-snapshot'

const headers = {
  'cache-control': 'private, no-store',
  vary: 'Cookie, Authorization',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
}

const notFound = HttpServerResponse.empty({ status: 404, headers })

const handler = Effect.gen(function* () {
  const { slug } = yield* HttpRouter.params
  const actor = yield* getOptionalActor

  if (!slug || !actor) return notFound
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
    catch: () => new HttpApiError.ServiceUnavailable(),
  })

  if (!post?.content || parseRichContent(post.content).document.canvas !== 'boneless')
    return notFound
  const binding = yield* CanvasPlaylistBinding
  const playlistId = yield* binding.resolve(post.id)

  if (!playlistId) return notFound
  const snapshot = yield* getCanvasPlaylistSnapshot(playlistId)

  if (!snapshot) return notFound

  return yield* HttpServerResponse.json(snapshot, { headers }).pipe(Effect.orDie)
}).pipe(Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 503, headers }))))

export const CanvasPlaylistRoutesLive = HttpRouter.add(
  'GET',
  '/api/content/posts/:slug/canvas/playlist',
  handler,
)
