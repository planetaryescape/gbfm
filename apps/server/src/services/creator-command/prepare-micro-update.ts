import { Effect } from 'effect'

import { Database } from '@/db/layer'
import { canonicalContentTags } from '@/lib/content-tags'
import { validateCanonicalContent } from '@/lib/mdx'
import { McpToolError } from '@/mcp/contracts'
import type { UpdateMicroPostInput } from '@/mcp/creator/contracts'
import { EditorialMcpConfig } from '@/mcp/editorial'
import { loadEditorialSnapshot } from '@/mcp/editorial-music/snapshot'
import { projectPost } from '@/mcp/model'
import { attachedMediaUrls } from '@/services/media-publication'
import { validatePostData } from '@/services/post.service'

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid canonical micro content.' })

export const prepareMicroUpdate = Effect.fn('CreatorCommand.prepareMicroUpdate')(function* (
  input: typeof UpdateMicroPostInput.Type,
  actorId: string,
  now: number,
) {
  const db = yield* Database
  const config = yield* EditorialMcpConfig

  const snapshot = yield* loadEditorialSnapshot(db, input.postId).pipe(
    Effect.mapError(
      (error) => new McpToolError({ code: error.code, message: 'Micro unavailable.' }),
    ),
  )

  if (snapshot.type !== 'micro' || !snapshot.creators?.some((creator) => creator.id === actorId))
    return yield* new McpToolError({ code: 'not_found', message: 'Micro not found.' })

  const before = yield* projectPost(snapshot, config).pipe(Effect.mapError(invalid))

  if (before.version !== input.expectedVersion)
    return yield* new McpToolError({
      code: 'conflict',
      message: 'Micro changed; read it before another edit.',
    })

  const content = input.content ?? snapshot.content
  const tags = input.tags === undefined ? undefined : canonicalContentTags(input.tags)

  if (tags && (tags.length > 20 || tags.some((tag) => tag.length > 100))) return yield* invalid()

  const patch = {
    title: input.title === undefined ? snapshot.title : input.title,
    content,
    updatedAt: new Date(Math.max(now, snapshot.updatedAt.getTime() + 1)),
  }

  const next = { ...snapshot, ...patch, tags: tags ?? snapshot.tags }

  yield* validatePostData({ type: 'micro', title: next.title, content: next.content }).pipe(
    Effect.mapError(invalid),
  )
  yield* validateCanonicalContent(next.content).pipe(Effect.mapError(invalid))

  if (attachedMediaUrls(next).some((url) => url.includes('/user-content/private/')))
    return yield* invalid()

  const after = yield* projectPost(next, config).pipe(Effect.mapError(invalid))

  return { snapshot, patch, tags, version: after.version }
})
