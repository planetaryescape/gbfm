import { Effect, Layer } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { EditorialToolError } from '../contracts'
import {
  EditorialAuthoringResult,
  SetEditorialCoauthorsInput,
  SetMicroMusicInput,
  SetPublishedEditorialTagsInput,
} from './contracts'
import { EditorialAuthoringService, EditorialAuthoringServiceLayer } from './service'

export const EditorialAuthoringToolkit = Toolkit.make(
  Tool.make('set_published_editorial_tags', {
    description:
      'Replace up to 20 distinct tags on your authored published editorial, atomically advancing its shared PostVersion while preserving body, title, slug, description, music associations, creators, artwork, type and published state. Requires posts:read and creator:write, latest get_post expectedVersion and a new UUIDv4 requestId. Exact original-result retries replay for 24 hours; changed retries and stale versions conflict; expired retries never write. No raw artwork, publication or ownership edits.',
    parameters: SetPublishedEditorialTagsInput,
    success: EditorialAuthoringResult,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['posts:read', 'creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_editorial_coauthors', {
    description:
      'Replace up to 50 unique existing user coauthors on your authored editorial, published or unpublished, preserving body, title, slug, description, tags, music, artwork, type and publication state. You must currently be a listed author and the replacement creatorIds must retain your own user ID; self-removal or ownership transfer is rejected with invalid_input before any write or receipt. Admin role alone does not grant access to unowned private posts. Requires posts:read and creator:write, latest get_post expectedVersion and a new UUIDv4 requestId. Exact retries replay the original result for 24 hours; changed retries and stale versions conflict; expired retries never write. No publication, body or artwork edits.',
    parameters: SetEditorialCoauthorsInput,
    success: EditorialAuthoringResult,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['posts:read', 'creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_micro_music', {
    description:
      'Replace the primary canonical music association on your authored micro using a complete musicEntityType and musicEntityId pair naming an existing public album, track or playlist, or both null to clear. Preserves body, title, tags, creators, artwork, type and publication state; never resolves URLs, imports providers or edits raw artwork. Requires posts:read and micros:publish, latest get_post expectedVersion and a new UUIDv4 requestId. Exact retries replay the original result for 24 hours; changed retries and stale versions conflict; expired retries never write.',
    parameters: SetMicroMusicInput,
    success: EditorialAuthoringResult,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['posts:read', 'micros:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

const handlers = Effect.gen(function* () {
  const service = yield* EditorialAuthoringService

  return {
    set_published_editorial_tags: service.setPublishedEditorialTags,
    set_editorial_coauthors: service.setEditorialCoauthors,
    set_micro_music: service.setMicroMusic,
  }
})

export const EditorialAuthoringHandlersLayer = EditorialAuthoringToolkit.toLayer(handlers)

export const EditorialAuthoringHandlersLive = EditorialAuthoringHandlersLayer.pipe(
  Layer.provide(EditorialAuthoringServiceLayer),
)

export const EditorialMetadataToolkit = Toolkit.make(
  EditorialAuthoringToolkit.tools.set_published_editorial_tags,
  EditorialAuthoringToolkit.tools.set_micro_music,
)

export const EditorialMetadataHandlersLayer = EditorialMetadataToolkit.toLayer(
  Effect.map(handlers, (all) => ({
    set_published_editorial_tags: all.set_published_editorial_tags,
    set_micro_music: all.set_micro_music,
  })),
)

export const EditorialMetadataHandlersLive = EditorialMetadataHandlersLayer.pipe(
  Layer.provide(EditorialAuthoringServiceLayer),
)
