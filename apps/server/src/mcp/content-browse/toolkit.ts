import { Effect, Layer } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  GetPublicReleaseInput,
  ListManagedEditorialsInput,
  ListManagedMixesInput,
  ListManagedShowsInput,
  ListPublicAudioInput,
  ListPublicCollectionsInput,
  ListPublicShowsInput,
  ManagedEditorialPage,
  ManagedMixPage,
  ManagedShowPage,
  PublicAudioPage,
  PublicCollectionPage,
  PublicReleaseResult,
  PublicShowPage,
} from './contracts'
import { ContentBrowseService, ContentBrowseServiceLayer } from './service'

export const ContentBrowseToolkit = Toolkit.make(
  Tool.make('list_managed_editorials', {
    description:
      'List your own published and unpublished editorial posts, or all editorial posts for an admin, using existing author management ownership rules. Requires creator:read. Bounded pagination, optional draft filter and title/slug/body query. Returns safe metadata only: no bodies, compiled content, media URLs or creator private data. Read only and safe to retry.',
    parameters: ListManagedEditorialsInput,
    success: ManagedEditorialPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_managed_mixes', {
    description:
      'List your own published and unpublished mixes, or all mixes for an admin, using existing author management ownership rules. Requires creator:read. Bounded pagination with optional tag filter and created/play sort. Returns safe metadata only: no body, audio URL, artwork URL or creator/artist graph. Read only and safe to retry.',
    parameters: ListManagedMixesInput,
    success: ManagedMixPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_managed_shows', {
    description:
      'List your own published and unpublished shows, or all shows for an admin, using existing author management ownership rules. Requires creator:read. Bounded pagination. Returns safe metadata only: no body, artwork URLs or host graph. Read only and safe to retry.',
    parameters: ListManagedShowsInput,
    success: ManagedShowPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_public_shows', {
    description:
      'List published GBFM shows with bounded pagination using the existing public show visibility predicate. Requires content:read. Returns public metadata and review links only: no drafts, bodies, artwork URLs or host data. Read only and safe to retry.',
    parameters: ListPublicShowsInput,
    success: PublicShowPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_public_audio', {
    description:
      'Browse published GBFM audio metadata by type, default mix, with bounded pagination and optional tag filter using the existing public audio visibility predicate. Requires content:read. Returns public metadata only: no drafts, bodies, audio or artwork URLs. Read only and safe to retry.',
    parameters: ListPublicAudioInput,
    success: PublicAudioPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_public_collections', {
    description:
      'List published listening collection metadata with bounded pagination using the existing public collection visibility predicate. Requires content:read. Returns collection id, title, description and owner display name only: no drafts, memberships, mix notes or private data. Read only and safe to retry.',
    parameters: ListPublicCollectionsInput,
    success: PublicCollectionPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_public_release', {
    description:
      'Read published release metadata by slug using the existing release draft and parent-label publication privacy predicate. Requires content:read. Missing, draft and unpublished-label releases return not_found. Returns safe metadata, tags, streaming links and review URL only: no release body, compiled content or artwork URLs. Read only and safe to retry.',
    parameters: GetPublicReleaseInput,
    success: PublicReleaseResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const ContentBrowseHandlersLayer = ContentBrowseToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* ContentBrowseService

    return {
      list_managed_editorials: service.listManagedEditorials,
      list_managed_mixes: service.listManagedMixes,
      list_managed_shows: service.listManagedShows,
      list_public_shows: service.listPublicShows,
      list_public_audio: service.listPublicAudio,
      list_public_collections: service.listPublicCollections,
      get_public_release: service.getPublicRelease,
    }
  }),
)

export const ContentBrowseHandlersLive = ContentBrowseHandlersLayer.pipe(
  Layer.provide(ContentBrowseServiceLayer),
)
