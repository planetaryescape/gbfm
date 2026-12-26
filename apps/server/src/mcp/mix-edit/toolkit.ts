import { Effect, Layer } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  GetMixForEditInput,
  MixForEditResult,
  UpdateMixContentInput,
  UpdateMixContentResult,
} from './contracts'
import { MixEditService, MixEditServiceLayer } from './service'

export const MixEditToolkit = Toolkit.make(
  Tool.make('get_mix_for_edit', {
    description:
      'Read a mix by id or slug, whether unpublished or already published, when you are a creator of the mix or an admin. Returns id, slug, title, exact canonical Markdown content, draft state and persisted revision for use as expectedRevision with update_mix_content. Requires creator:read. Read-only and safe to retry.',
    parameters: GetMixForEditInput,
    success: MixForEditResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_mix_content', {
    description:
      'Replace only the canonical Markdown content of a mix by id or slug, whether unpublished or already published, when you are a creator of the mix or an admin. WARNING: edits to published mixes immediately change live pages. Requires creator:read and creator:write, the latest get_mix_for_edit revision as expectedRevision and a new UUIDv4 requestId. Never changes publication state, slug, title, description, audio URL, creators, tags, artists, show/episode or artwork. Exact retries within 24 hours replay the original committed result after current authorization checks; changed retries and stale revisions conflict; expired keys never write again.',
    parameters: UpdateMixContentInput,
    success: UpdateMixContentResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read', 'creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const MixEditHandlersLive = MixEditToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* MixEditService

    return {
      get_mix_for_edit: service.get,
      update_mix_content: service.updateContent,
    }
  }),
).pipe(Layer.provide(MixEditServiceLayer))
