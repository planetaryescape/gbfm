import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import { ListeningCommandService } from './commands'
import {
  CollectionCommandResult,
  CollectionDeletedResult,
  CreateCollectionInput,
  DeleteCollectionInput,
  DeleteSavedMixInput,
  SavedMixCommandResult,
  SavedMixDeletedResult,
  SavedMixesCommandResult,
  SaveMixInput,
  SaveMixesInput,
  SetCollectionMembershipInput,
  SetCollectionPublishedInput,
  SetListeningPublishedInput,
  SetListeningStatusInput,
  UpdateCollectionInput,
  UpdateListeningNotesInput,
  UpdateListeningTitleInput,
} from './contracts'

/** Separate from read composition: P1 activates this only with the common receipt layer. */
export const ListeningCommandToolkit = Toolkit.make(
  Tool.make('save_mix', {
    description:
      'Save a supported external mix privately. Existing saves retain their title, notes, status and visibility. Reuse the same requestId only for the same intent.',
    parameters: SaveMixInput,
    success: SavedMixCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('save_mixes', {
    description:
      'Save 1–200 explicitly supplied external mix URL/title pairs privately in one full-batch command. Requires listening:read and listening:write. Canonicalizes supplied URLs without previewing or fetching providers. One UUIDv4 requestId identifies the whole batch; identical retries within 24 hours replay the original receipt, changed input conflicts, and expired keys never execute again. Existing saves keep their original title, notes, status and visibility; duplicate canonical URLs in caller order keep the first save or existing row unchanged. Reports accepted supplied entries, unique canonical URLs and within-batch duplicate count. All inserts and the receipt commit or roll back together; success is durable batch acceptance, not provider verification, delivery or publication.',
    parameters: SaveMixesInput,
    success: SavedMixesCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_listening_notes', {
    description:
      'Replace only the notes of your saved mix, private or published, at the version you read. WARNING: editing notes on a published mix immediately changes live public collection pages. Cannot change title, status or publication state. Retry the identical requestId after a lost response.',
    parameters: UpdateListeningNotesInput,
    success: SavedMixCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_listening_title', {
    description:
      'Replace only the title of your saved mix, private or published, at the version you read. WARNING: editing a published mix title immediately changes live public collection pages. Cannot change notes, status or publication state. Retry the identical requestId after a lost response.',
    parameters: UpdateListeningTitleInput,
    success: SavedMixCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_listening_status', {
    description:
      'Set your saved mix’s listening status at the version you read, private or published, without changing its title, notes or publication. Retry with the identical requestId and arguments.',
    parameters: SetListeningStatusInput,
    success: SavedMixCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_listening_published', {
    description:
      'Explicitly publish or unpublish your saved mix at the version you read. Requires listening:read, listening:write and listening:publish. WARNING: publishing makes the mix and its notes visible wherever eligible collections are public. Never changes title, notes, status or collection membership. Retry the identical requestId and arguments.',
    parameters: SetListeningPublishedInput,
    success: SavedMixCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write', 'listening:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('delete_saved_mix', {
    description:
      'Delete one of your saved mixes at its observed version. Requires listening:read, listening:write and listening:delete. Removes its collection memberships and increments the revision of every affected collection; never deletes collections. Does not publish or require publication. Retry the identical requestId and arguments after a lost response to recover the original deletion acknowledgement.',
    parameters: DeleteSavedMixInput,
    success: SavedMixDeletedResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write', 'listening:delete'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('create_collection', {
    description:
      'Create a private listening collection. Reuse the identical requestId and arguments after a lost response to recover the original collection, not create another. Publishing requires a separate set_collection_published call.',
    parameters: CreateCollectionInput,
    success: CollectionCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_collection', {
    description:
      'Edit only supplied title/description fields on your listening collection at the version you read, private or published. Empty description clears it; omitted fields stay unchanged. WARNING: editing a published collection immediately changes live public metadata. Cannot publish or unpublish.',
    parameters: UpdateCollectionInput,
    success: CollectionCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_collection_published', {
    description:
      'Explicitly publish or unpublish your listening collection at the version you read. Requires listening:read, listening:write and listening:publish. Publishing does not make private member mixes public. Never changes metadata or membership. Retry the identical requestId and arguments.',
    parameters: SetCollectionPublishedInput,
    success: CollectionCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write', 'listening:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_collection_membership', {
    description:
      'Include or remove one of your saved mixes in one of your collections at the collection version you read. Both targets must be yours; either may be public or private. WARNING: changing membership of a published collection can immediately change its public mix list. Never changes either publication state. Retry the identical requestId, never replay an old desired state under a new key.',
    parameters: SetCollectionMembershipInput,
    success: CollectionCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('delete_collection', {
    description:
      'Delete one of your listening collections at its observed version. Requires listening:read, listening:write and listening:delete. Removes its membership rows but never deletes saved mixes. Does not publish or require publication. Retry the identical requestId and arguments after a lost response to recover the original deletion acknowledgement.',
    parameters: DeleteCollectionInput,
    success: CollectionDeletedResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['listening:read', 'listening:write', 'listening:delete'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const ListeningCommandToolHandlersLayer = ListeningCommandToolkit.toLayer(
  Effect.gen(function* () {
    const commands = yield* ListeningCommandService

    return {
      save_mix: commands.saveMix,
      save_mixes: commands.saveMixes,
      update_listening_notes: commands.updateListeningNotes,
      update_listening_title: commands.updateListeningTitle,
      set_listening_status: commands.setListeningStatus,
      set_listening_published: commands.setListeningPublished,
      delete_saved_mix: commands.deleteSavedMix,
      create_collection: commands.createCollection,
      update_collection: commands.updateCollection,
      set_collection_published: commands.setCollectionPublished,
      set_collection_membership: commands.setCollectionMembership,
      delete_collection: commands.deleteCollection,
    }
  }),
)
