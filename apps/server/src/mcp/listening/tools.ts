import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  CollectionDetailResult,
  CollectionMixesInput,
  CollectionMixesResult,
  CollectionPage,
  GetCollectionInput,
  GetSavedMixInput,
  ListeningPageInput,
  SavedMixDetailResult,
  SavedMixPage,
} from './contracts'
import { ListeningReadService } from './reads'

/** Only safe reads are registered; commands remain schema/replay gated. */
export const ListeningToolkit = Toolkit.make(
  Tool.make('list_saved_mixes', {
    description:
      'List your own saved external mixes, including private notes. Requires listening:read. Bounded pagination; never reads another listener’s library.',
    parameters: ListeningPageInput,
    success: SavedMixPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_collections', {
    description:
      'List your own listening collection metadata, including private collections. Requires listening:read. Bounded pagination; no membership counts.',
    parameters: ListeningPageInput,
    success: CollectionPage,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_saved_mix', {
    description:
      'Read one of your own saved mixes, including private notes and its current revision. Requires listening:read. Missing and other-owner IDs return the same not_found. Read-only; no URL fetching.',
    parameters: GetSavedMixInput,
    success: SavedMixDetailResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_collection', {
    description:
      'Read one of your own listening collections, including private metadata and its current revision. Requires listening:read. Missing and other-owner IDs return the same not_found. Read-only; no membership counts.',
    parameters: GetCollectionInput,
    success: CollectionDetailResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('list_collection_mixes', {
    description:
      'List the saved mixes in one of your own listening collections, including private notes. Requires listening:read. Bounded pagination; returns no global counts and never reads another listener’s collection or mixes.',
    parameters: CollectionMixesInput,
    success: CollectionMixesResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

/** P1 composes this handler layer and toolkit; no registry or OAuth edits in L1. */
export const ListeningToolHandlersLayer = ListeningToolkit.toLayer(
  Effect.gen(function* () {
    const reads = yield* ListeningReadService

    return {
      list_saved_mixes: reads.listSavedMixes,
      list_collections: reads.listCollections,
      get_saved_mix: reads.getSavedMix,
      get_collection: reads.getCollection,
      list_collection_mixes: reads.listCollectionMixes,
    }
  }),
)
