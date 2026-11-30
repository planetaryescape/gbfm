import { Effect, Layer } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import { CreatorCommandResult } from '../creator/contracts'
import {
  CreateDraftMixInput,
  DraftMixResult,
  GetDraftMixInput,
  PrepareMixAudioInput,
  PreparedMixAudio,
} from './contracts'
import { MixUploadService, MixUploadServiceLayer } from './service'

export const MixUploadToolkit = Toolkit.make(
  Tool.make('prepare_mix_audio_upload', {
    description:
      'Prepare a private create-only audio PUT, maximum 200 MiB. Requires creator:write and assets:upload. Supply UUIDv4 requestId, exact original byte size and base64 MD5. PUT raw file bytes directly to uploadUrl with ALL returned headers within 15 minutes; never send audio bytes through MCP. Identical retries reuse the same owned object and original deadline, not necessarily the same signed URL. Changed retries conflict; expired requests never mint a new upload. Then create_draft_mix with the exact same upload input. No mix creation or publication.',
    parameters: PrepareMixAudioInput,
    success: PreparedMixAudio,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('create_draft_mix', {
    description:
      'Create your own unpublished mix from a completed prepare_mix_audio_upload receipt less than 24 hours old. Requires creator:write and assets:upload. Supply a new UUIDv4 requestId, the exact original upload input, an explicit title and canonical Markdown content, preserving tracklist order and repeats. Verifies stored size and signed receipt; never accepts arbitrary media URLs, owners or publication fields. One upload attaches to one mix. Identical retries replay the original acknowledgement for 24 hours; changed retries conflict. Never publishes.',
    parameters: CreateDraftMixInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_draft_mix', {
    description:
      'Read your own unpublished mix by its stable mixId, including exact body, private audio URL and persisted revision. Requires creator:read. Never returns published mixes, another creator’s mix or an admin-wide view.',
    parameters: GetDraftMixInput,
    success: DraftMixResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const MixUploadHandlersLive = MixUploadToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* MixUploadService

    return {
      prepare_mix_audio_upload: service.prepare,
      create_draft_mix: service.create,
      get_draft_mix: service.get,
    }
  }),
).pipe(Layer.provide(MixUploadServiceLayer))
