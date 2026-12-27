import { Effect, Layer } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  CreateReleaseInput,
  DeleteReleaseInput,
  GetReleaseForEditInput,
  PrepareReleaseArtworkUploadInput,
  PreparedReleaseArtworkUpload,
  PublishReleaseInput,
  ReleaseCommandResult,
  ReleaseForEditResult,
  ReplaceReleaseArtworkInput,
  UnpublishReleaseInput,
  UpdateReleaseMetadataInput,
} from './contracts'
import { ReleaseEditService, ReleaseEditServiceLayer } from './service'

export const ReleaseEditToolkit = Toolkit.make(
  Tool.make('create_release', {
    description:
      'Create one unpublished release draft for a label you manage or as an admin. Requires creator:write and a UUIDv4 requestId. Supply title, canonical Markdown content, labelId, valid releaseDate and optional slug, description, tags and streaming links. You must be a creator of the label. Never publishes, accepts raw artwork URLs or changes other releases. Identical retries within 24 hours replay the original release revision 0; changed payloads conflict.',
    parameters: CreateReleaseInput,
    success: ReleaseCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_release_for_edit', {
    description:
      'Read one release by id or slug, whether draft or published, when you manage its label or are an admin. Returns persisted revision, publication state, title, description, exact canonical Markdown content, tags, labelId, releaseDate, streaming links, current artwork URL and timestamps. Requires creator:read. Read-only and safe to retry.',
    parameters: GetReleaseForEditInput,
    success: ReleaseForEditResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_release_metadata', {
    description:
      'Replace supplied supported metadata on a release you manage or as an admin. Fields: title, description (null clears), slug, canonical Markdown content, tags, labelId, releaseDate and streamingLinks. Requires creator:read and creator:write, observed expectedRevision and a new UUIDv4 requestId. Omitted fields stay unchanged; artwork uses replace_release_artwork and publication state uses publish_release or unpublish_release. WARNING: edits to published releases immediately change live pages. Omitted media URLs are preserved and content images are rewritten to permanent public copies when published. Exact retries replay the original result after current authorization checks; stale revisions and changed payloads conflict.',
    parameters: UpdateReleaseMetadataInput,
    success: ReleaseCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read', 'creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('publish_release', {
    description:
      'Publish one draft release you manage at its observed revision. Requires creator:write and separately consented content:publish plus a UUIDv4 requestId. Rewrites private artwork and inline media references to permanent deterministic public copies and advances the persisted revision. Exact retries replay the original transition and repair missing public copies; stale revisions conflict. Never changes ownership or deletes content.',
    parameters: PublishReleaseInput,
    success: ReleaseCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('unpublish_release', {
    description:
      'Return one published release you manage to unpublished draft state at its observed revision. Requires creator:write and separately consented content:publish plus a UUIDv4 requestId. Preserves existing permanent public media copies; does not delete bytes or change ownership. Exact retries replay the original acknowledgement; stale revisions conflict.',
    parameters: UnpublishReleaseInput,
    success: ReleaseCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('delete_release', {
    description:
      'Delete one observed release you manage at its expected revision. Requires creator:write and separately consented content:delete plus a UUIDv4 requestId. Removes only the release and its owned tag links; does not delete label records, storage objects or revoke permanent public media copies. Exact retries replay the saved deletion acknowledgement after current authorization checks; stale revisions and changed inputs conflict.',
    parameters: DeleteReleaseInput,
    success: ReleaseCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'content:delete'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('prepare_release_artwork_upload', {
    description:
      'Prepare a private create-only JPEG, PNG or WebP release artwork upload, maximum 10 MiB. Requires creator:write and assets:upload. Supply a UUIDv4 requestId, filename, MIME type, exact original byte size and base64 MD5. PUT raw image bytes directly to uploadUrl with ALL returned headers within 5 minutes; never send image bytes through MCP. Then use replace_release_artwork with the exact original upload input. Identical retries reuse the same owned object and original deadline; changed retries conflict; expired requests require a new requestId.',
    parameters: PrepareReleaseArtworkUploadInput,
    success: PreparedReleaseArtworkUpload,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('replace_release_artwork', {
    description:
      'Replace one release cover artwork you manage using a completed prepare_release_artwork_upload receipt less than 24 hours old. Requires creator:write and assets:upload, observed expectedRevision and a new UUIDv4 requestId. Supply the exact original preparation input as coverUpload; raw URLs are rejected. Checks owned upload rows and stored object receipts in the same batch as revision CAS, asset attachment and durable receipt; published releases publish permanent public copies. Exact retries replay the original result.',
    parameters: ReplaceReleaseArtworkInput,
    success: ReleaseCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const ReleaseEditHandlersLayer = ReleaseEditToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* ReleaseEditService

    return {
      create_release: service.createRelease,
      get_release_for_edit: service.getReleaseForEdit,
      update_release_metadata: service.updateReleaseMetadata,
      publish_release: service.publishRelease,
      unpublish_release: service.unpublishRelease,
      delete_release: service.deleteRelease,
      prepare_release_artwork_upload: service.prepareReleaseArtworkUpload,
      replace_release_artwork: service.replaceReleaseArtwork,
    }
  }),
)

export const ReleaseEditHandlersLive = ReleaseEditHandlersLayer.pipe(
  Layer.provide(ReleaseEditServiceLayer),
)
