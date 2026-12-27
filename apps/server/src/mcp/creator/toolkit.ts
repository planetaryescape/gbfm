import { Effect, Layer } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { CreatorPostCommands } from '@/services/creator-command/post-command'
import {
  CreatorCommandService,
  CreatorCommandServiceLayer,
} from '@/services/creator-command/service'

import { McpAuthorizationLive, McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  CreateShowInput,
  GetShowForEditInput,
  PrepareArtworkUploadInput,
  PreparedArtworkUpload,
  PublishMixInput,
  PublishShowInput,
  ReplaceMixArtworkInput,
  ReplaceMixAudioInput,
  ReplaceShowArtworkInput,
  ShowForEditResult,
  UpdateMixMetadataInput,
  UpdateShowMetadataInput,
} from './authoring-contracts'
import { CreatorAuthoringService, CreatorAuthoringServiceLayer } from './authoring-service'
import {
  CreateMicroPostInput,
  CreatorCommandResult,
  DeleteContentInput,
  ListCreatorDraftsInput,
  ListCreatorDraftsResult,
  PublishEditorialInput,
  QuoteMicroPostInput,
  ReplyToMicroPostInput,
  UnpublishContentInput,
  UpdateCreatorMetadataInput,
  UpdateMicroPostInput,
} from './contracts'

export const CreatorToolkit = Toolkit.make(
  Tool.make('update_micro_post', {
    description:
      'Edit supplied title, content or tags on your own GBFM tweet at its existing URL. WARNING: editing a published tweet immediately changes the live page. Requires posts:read and micros:publish, latest get_post expectedVersion and a new UUIDv4 requestId. Omitted fields are preserved; title:null clears it, tags:[] clears tags. Canonical Markdown supports native music cards. Never changes slug, ownership, thread, quote, music associations or publication state. No imports, provider calls, private-media copying or notifications. Identical retries replay the original acknowledgement for 24 hours after current authorization and ownership checks; changed input and stale versions conflict, expired keys never write again.',
    parameters: UpdateMicroPostInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['posts:read', 'micros:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_creator_drafts', {
    description:
      'List only your unpublished mixes and shows, with persisted revisions and review links. No private bodies or media URLs. Requires creator:read; default 20, maximum 50 with explicit pagination.',
    parameters: ListCreatorDraftsInput,
    success: ListCreatorDraftsResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_creator_metadata', {
    description:
      'Replace supplied title/description fields on your unpublished mix or show. Omitted fields stay unchanged and description:null clears it. No publication, owner, media, body or tag edits. Requires creator:write, observed expectedRevision and a UUIDv4 requestId. Identical retries return the original acknowledgement for 24 hours; changed payloads and stale revisions conflict.',
    parameters: UpdateCreatorMetadataInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('create_micro_post', {
    description:
      'Publish a new canonical micro post publicly as yourself. Accepts optional tags, canonicalizes known aliases and saves standalone hashtag paragraphs such as #hip hop as actual tags without changing the body. Prefer explicit tags for metadata. Requires separately consented micros:publish and UUIDv4 requestId. No announcement, provider operation or private-media copying. Identical retries create one logical post and return its original shared PostVersion for later explicit lifecycle commands.',
    parameters: CreateMicroPostInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['micros:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('reply_to_micro_post', {
    description:
      'Publish a canonical reply as yourself to a public micro. Requires separately consented micros:publish, canonical parentPostId and UUIDv4 requestId. The complete public, unbanned ancestor chain is checked inside the INSERT; server derives root and depth, capped at8. No private-media copy or notification. Identical retries return one original reply and its shared PostVersion.',
    parameters: ReplyToMicroPostInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['micros:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('quote_micro_post', {
    description:
      'Publish a native top-level quote-tweet as yourself with exact content and quotedPostId, never a reply or source edit. Requires micros:publish and UUIDv4 requestId. The quoted micro and its complete ancestor chain must be public and unbanned, checked again inside the INSERT. No provider calls, media copying or notifications. Identical retries within 24 hours return one original quote and its shared PostVersion; changed input conflicts and expired keys never publish again.',
    parameters: QuoteMicroPostInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['micros:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('publish_editorial', {
    description:
      'Publish your unpublished editorial using its observed shared PostVersion and UUIDv4 requestId. Requires posts:read,drafts:write and separately consented content:publish. Generate requestId once; reuse identical arguments after a timeout. Within 24 hours retries replay the original transition and repair unfinished deterministic artwork copies without publishing again. Expired keys never publish again. No announcement; public media copies are permanent.',
    parameters: PublishEditorialInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['posts:read', 'drafts:write', 'content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('unpublish_content', {
    description:
      'Unpublish your exact post, micro, mix or show at its observed version/revision. Requires separately consented content:publish plus target write scopes: posts:read+drafts:write for posts, micros:publish for micros, creator:write for mixes/shows. UUIDv4 requestId required. Does not revoke permanent public media copies or change dependents; replay returns only the saved acknowledgement.',
    parameters: UnpublishContentInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('delete_content', {
    description:
      'Delete exactly your observed post, micro, mix or show. Requires separately consented content:delete plus target write scopes: posts:read+drafts:write for posts, micros:publish for micros, creator:write for mixes/shows. UUIDv4 requestId required. Refuses dependent content or user state; does not revoke public media bytes. Identical retry returns only its saved deletion acknowledgement after current access checks.',
    parameters: DeleteContentInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:delete'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const CreatorToolHandlersLayer = CreatorToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* CreatorCommandService

    return {
      list_creator_drafts: service.listCreatorDrafts,
      update_creator_metadata: service.updateCreatorMetadata,
      create_micro_post: service.createMicroPost,
      update_micro_post: service.updateMicroPost,
      reply_to_micro_post: service.replyToMicroPost,
      quote_micro_post: service.quoteMicroPost,
      publish_editorial: service.publishEditorial,
      unpublish_content: service.unpublishContent,
      delete_content: service.deleteContent,
    }
  }),
)

export const PublishingToolkit = Toolkit.make(
  CreatorToolkit.tools.update_micro_post,
  CreatorToolkit.tools.create_micro_post,
  CreatorToolkit.tools.reply_to_micro_post,
  CreatorToolkit.tools.quote_micro_post,
  CreatorToolkit.tools.publish_editorial,
)

export const PublishingToolHandlersLayer = PublishingToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* CreatorPostCommands

    return {
      create_micro_post: service.createMicroPost,
      update_micro_post: service.updateMicroPost,
      reply_to_micro_post: service.replyToMicroPost,
      quote_micro_post: service.quoteMicroPost,
      publish_editorial: service.publishEditorial,
    }
  }),
)

export const CreatorLifecycleToolkit = Toolkit.make(
  CreatorToolkit.tools.list_creator_drafts,
  CreatorToolkit.tools.update_creator_metadata,
  CreatorToolkit.tools.unpublish_content,
  CreatorToolkit.tools.delete_content,
)

export const CreatorLifecycleHandlersLayer = CreatorLifecycleToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* CreatorCommandService

    return {
      list_creator_drafts: service.listCreatorDrafts,
      update_creator_metadata: service.updateCreatorMetadata,
      unpublish_content: service.unpublishContent,
      delete_content: service.deleteContent,
    }
  }),
)

export const CreatorLifecycleHandlersLive = CreatorLifecycleHandlersLayer.pipe(
  Layer.provide(CreatorCommandServiceLayer),
  Layer.provide(McpAuthorizationLive),
)

export const CreatorAuthoringToolkit = Toolkit.make(
  Tool.make('update_mix_metadata', {
    description:
      'Replace supplied supported metadata on your authored mix, published or unpublished. Fields: title, description (null clears), slug, tags, artistIds, creatorIds, showId (null detaches), episodeNumber (null clears). Requires creator:read and creator:write, observed expectedRevision and a new UUIDv4 requestId. Content uses update_mix_content; artwork and audio replacement require staged upload receipts. WARNING: edits to published mixes immediately change live pages. Exact retries within 24 hours replay the original result after current authorization checks; changed payloads and stale revisions conflict.',
    parameters: UpdateMixMetadataInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read', 'creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('publish_mix', {
    description:
      'Publish one own draft mix at its observed revision. Requires creator:write and separately consented content:publish plus a UUIDv4 requestId. Rewrites private media references to permanent deterministic public copies and advances the persisted revision. Never accepts raw URLs, changes ownership or deletes content. Exact retries replay the original transition and repair missing public copies; stale revisions conflict.',
    parameters: PublishMixInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('replace_mix_audio', {
    description:
      'Replace one own mix audio track using a completed prepare_mix_audio_upload receipt less than 24 hours old. Requires creator:write and assets:upload, target mix, observed expectedRevision and a new UUIDv4 requestId. Supply the exact original preparation input as upload; raw URLs are rejected. The staged object size and signed receipt are verified, the asset attaches in the same batch as the mix update and durable receipt, and published mixes publish a deterministic public copy. Exact retries replay the original result; stale revisions and changed inputs conflict.',
    parameters: ReplaceMixAudioInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('prepare_artwork_upload', {
    description:
      'Prepare a private create-only JPEG, PNG or WebP artwork upload, maximum 10 MiB. Requires creator:write and assets:upload. Supply a UUIDv4 requestId, filename, MIME type, exact original byte size and base64 MD5. PUT raw image bytes directly to uploadUrl with ALL returned headers within 5 minutes; never send image bytes through MCP. Then use replace_mix_artwork or replace_show_artwork with the exact original upload input. Identical retries reuse the same owned object and original deadline; changed retries conflict; expired requests require a new requestId.',
    parameters: PrepareArtworkUploadInput,
    success: PreparedArtworkUpload,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('replace_mix_artwork', {
    description:
      'Replace one own mix cover and/or banner using completed prepare_artwork_upload receipts less than 24 hours old. Requires creator:write and assets:upload, observed expectedRevision and a new UUIDv4 requestId. Supply the exact original preparation input for coverUpload and/or bannerUpload; raw URLs are rejected. Checks owned upload rows and stored object receipts in the same batch as revision CAS, asset attachment and durable receipt; published mixes publish permanent public copies. Exact retries replay the original result.',
    parameters: ReplaceMixArtworkInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'assets:upload'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('create_show', {
    description:
      'Create your own unpublished show draft with title, canonical Markdown content and optional slug, description, tags and co-host IDs. Requires creator:write and a UUIDv4 requestId; you are always recorded as a host. Omitted slug is generated from the title. Never publishes, accepts artwork URLs or changes another creator data. Exact retries return the original show and revision 0; changed payloads conflict.',
    parameters: CreateShowInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_show_for_edit', {
    description:
      'Read one show by id or slug for authoring when you are a host or an admin. Returns persisted revision, draft state, title, description, exact canonical content, tags, host IDs and current artwork URLs. Requires creator:read. Read-only and safe to retry.',
    parameters: GetShowForEditInput,
    success: ShowForEditResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_show_metadata', {
    description:
      'Replace supplied supported metadata on your authored show, published or unpublished. Fields: title, description (null clears), slug, canonical Markdown content, tags, hostIds. Requires creator:read and creator:write, observed expectedRevision and a new UUIDv4 requestId. Omitted fields stay unchanged; artwork requires replace_show_artwork; publication state uses publish_show or unpublish_content. WARNING: edits to published shows immediately change live pages. Exact retries replay the original result after current authorization checks; stale revisions and changed payloads conflict.',
    parameters: UpdateShowMetadataInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read', 'creator:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('publish_show', {
    description:
      'Publish one own draft show at its observed revision. Requires creator:write and separately consented content:publish plus a UUIDv4 requestId. Rewrites private media references to permanent deterministic public copies and advances the persisted revision. Exact retries replay the original transition and repair missing public copies; stale revisions conflict.',
    parameters: PublishShowInput,
    success: CreatorCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:write', 'content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('replace_show_artwork', {
    description:
      'Replace one own show cover and/or banner using completed prepare_artwork_upload receipts less than 24 hours old. Requires creator:write and assets:upload, observed expectedRevision and a new UUIDv4 requestId. Supply the exact original preparation input for coverUpload and/or bannerUpload; raw URLs are rejected. Checks owned upload rows and stored object receipts in the same batch as revision CAS, asset attachment and durable receipt; published shows publish permanent public copies. Exact retries replay the original result.',
    parameters: ReplaceShowArtworkInput,
    success: CreatorCommandResult,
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

export const CreatorAuthoringHandlersLayer = CreatorAuthoringToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* CreatorAuthoringService

    return {
      update_mix_metadata: service.updateMixMetadata,
      publish_mix: service.publishMix,
      replace_mix_audio: service.replaceMixAudio,
      prepare_artwork_upload: service.prepareArtworkUpload,
      replace_mix_artwork: service.replaceMixArtwork,
      create_show: service.createShow,
      get_show_for_edit: service.getShowForEdit,
      update_show_metadata: service.updateShowMetadata,
      publish_show: service.publishShow,
      replace_show_artwork: service.replaceShowArtwork,
    }
  }),
)

export const CreatorAuthoringHandlersLive = CreatorAuthoringHandlersLayer.pipe(
  Layer.provide(CreatorAuthoringServiceLayer),
)
