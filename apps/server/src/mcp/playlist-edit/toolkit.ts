import { Effect, Layer, Option, Schema } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { Database } from '@/db/layer'
import { loadPlaylistEditSnapshot } from '@/services/music-entity/playlist-snapshot'
import {
  applyPlaylistCommandEffect,
  previewPlaylistCommandEffect,
} from '@/services/music-entity/playlist.service'
import { PlaylistEnrichmentQueue } from '@/services/playlist-enrichment-queue'

import { McpAuthorizationLive, McpPermission } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import { MusicImportArtworkLayer } from '../music-import/artwork'
import { MusicImportCommandsLayer } from '../music-import/commands'
import { MusicImportExecutionAuthorityLayer } from '../music-import/execution-authority'
import { MusicUrlImport, MusicUrlImportLayer } from '../music-import/service'
import { McpArtworkStoreLayer } from '../operations/staged-store'
import { McpOperationStore } from '../operations/store'
import {
  AddPlaylistTrackFromUrl,
  AddPlaylistTracks,
  CreatePlaylist,
  DeletePlaylist,
  ImportPlaylistFromUrl,
  LocalPlaylistCommand,
  PlaylistEditInput,
  PlaylistEditSnapshot,
  PlaylistCommandResult,
  PlaylistDeleteResult,
  PlaylistImportStatusInput,
  PlaylistImportStatusResult,
  PlaylistPreviewResult,
  PlaylistProviderAcceptanceResult,
  PlaylistUrlAddResult,
  PreviewPlaylistChanges,
  PublishPlaylist,
  RemovePlaylistTracks,
  ReorderPlaylistTracks,
  SyncPlaylistLinks,
  UnpublishPlaylist,
  UpdatePlaylist,
  deletePlaylistScopes,
  playlistCommandScopes,
  playlistImportStatusScopes,
  playlistProviderCommandScopes,
} from './contracts'
import { applyDeletePlaylistCommandEffect } from './delete'
import { admitPlaylistImportFromUrlEffect, admitSyncPlaylistLinksEffect } from './provider'
import { readPlaylistImportStatusEffect } from './status'
import { addPlaylistTrackFromUrlEffect } from './url-add'

// Admission supplies this at request time; never capture an actor during layer construction.
const requestAuthority = Effect.fn('PlaylistEdit.requestAuthority')(function* () {
  const authority = yield* Effect.serviceOption(CommandAuthority)

  if (Option.isNone(authority))
    return yield* new McpToolError({ code: 'access_denied', message: 'No command authority.' })

  return authority.value
})

const command = <Name extends string, P extends Schema.Constraint>(
  name: Name,
  parameters: P,
  description: string,
  publish = false,
) =>
  Tool.make(name, {
    description,
    parameters,
    success: PlaylistCommandResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, {
      scopes: publish ? ['playlists:write', 'playlists:publish'] : ['playlists:write'],
    })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true)

/** Provider playlist import and sync persist durable accepted intents and run through the existing worker. */
export const PlaylistEditToolkit = Toolkit.make(
  Tool.make('get_playlist_for_edit', {
    description:
      'Admin-only read of a GBFM playlist, including unpublished playlists, its current revision and complete ordered track IDs. Requires playlists:write. Read before editing; never refresh a stale revision and replay old intent automatically. Max 500 memberships; no provider calls or writes.',
    parameters: PlaylistEditInput,
    success: PlaylistEditSnapshot,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['playlists:write'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  command(
    'create_playlist',
    CreatePlaylist,
    'Admin-only: create an empty unpublished GBFM playlist. UUIDv4 requestId is the retry identity; same key with changed input conflicts. No import/provider work.',
  ),
  command(
    'update_playlist',
    UpdatePlaylist,
    'Admin-only metadata patch at caller expectedRevision. No publication or actor fields. Omitted keys preserve; null clears nullable metadata.',
  ),
  command(
    'add_playlist_tracks',
    AddPlaylistTracks,
    'Append 1–100 distinct existing GBFM track IDs in caller order; existing memberships keep positions/dates. Max 500 members; no implicit imports. Requires expectedRevision.',
  ),
  command(
    'remove_playlist_tracks',
    RemovePlaylistTracks,
    'Remove 1–100 named memberships at expectedRevision. Missing memberships are no-ops; surviving positions/dates remain. Admin-only.',
  ),
  command(
    'reorder_playlist_tracks',
    ReorderPlaylistTracks,
    'Replace order using the exact complete current track ID set at expectedRevision. Positions become 0..n−1; membership dates remain. Max 500. Admin-only.',
  ),
  command(
    'publish_playlist',
    PublishPlaylist,
    'Explicit admin publication with playlists:publish consent, caller revision and UUIDv4 retry key. Publish immediately; already public is a fenced no-op.',
    true,
  ),
  command(
    'unpublish_playlist',
    UnpublishPlaylist,
    'Explicit admin unpublication with playlists:publish consent, caller revision and UUIDv4 retry key. Already unpublished is a fenced no-op.',
    true,
  ),
  Tool.make('add_playlist_track_from_url', {
    description:
      'Admin-only synchronous guarded URL add at caller expectedRevision with UUIDv4 retry key. A common accepted-intent receipt binds the full normalized playlistId, expectedRevision and track URL before provider work. Resolves one track URL through the shared guarded catalogue import receipt with artwork preserved, then appends it through the shared playlist command receipt/CAS. Requires playlists:write catalogue:write catalogue:import providers:read. Stale playlist revisions fail before provider work. Playlist/album/artist URLs are rejected. The catalogue track import may commit even if a concurrent playlist edit blocks membership; that failure never rebases or repeats provider work on identical retry. Changed playlistId/expectedRevision with the same requestId conflicts. Identical retries replay original dispositions and results; changed payloads conflict.',
    parameters: AddPlaylistTrackFromUrl,
    success: PlaylistUrlAddResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: playlistProviderCommandScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true)
    .annotate(Tool.Strict, true),
  Tool.make('import_playlist_from_url', {
    description:
      'Admin-only asynchronous playlist import acceptance for one exact Spotify playlist URL. Requires playlists:write catalogue:write catalogue:import providers:read. Persists immutable accepted intent, durable verified grant/session authority, root status and a common receipt before any provider work. Queue delivery is distinct from completion; read progress and final outcome with get_playlist_import_status. Identical requestId replay returns the original acceptance without repeating provider work or rebasing. Bounded import supports at most 500 ordered entries; preserve policy is default and replace_members requests best-effort playlist artwork. No external membership reconciliation is performed beyond the accepted bounded import entries.',
    parameters: ImportPlaylistFromUrl,
    success: PlaylistProviderAcceptanceResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: playlistProviderCommandScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true)
    .annotate(Tool.Strict, true),
  Tool.make('sync_playlist_links', {
    description:
      'Admin-only asynchronous playlist metadata refresh and current-member link enrichment acceptance at caller expectedRevision. Requires playlists:write catalogue:write catalogue:import providers:read. Requires an existing exact verified Spotify playlist source and persists immutable accepted intent, authority and status before provider work. The worker refreshes playlist title/description with best-effort staged artwork and enriches links only for current members that already have a Spotify link through the shared canonical enrichment policy. Current memberships, positions and dates are preserved; external playlist membership is never reconciled. Stale revisions fail before acceptance; identical requestId replay never repeats provider work. Read progress with get_playlist_import_status; playlist deletion retires the operation.',
    parameters: SyncPlaylistLinks,
    success: PlaylistProviderAcceptanceResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: playlistProviderCommandScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true)
    .annotate(Tool.Strict, true),
  Tool.make('delete_playlist', {
    description:
      'Admin-only destructive deletion at caller expectedRevision with UUIDv4 retry key and explicit playlists:write + playlists:delete consent. Publishing consent does not authorize deletion. Removes playlist links, source identities and memberships, and retires linked import statuses in the same receipt-fenced batch. Post references remain restricted; no implicit cascade. Authorized identical retries replay the original deletion outcome for 24 hours even after the row is gone; a fresh key against an absent playlist returns not_found.',
    parameters: DeletePlaylist,
    success: PlaylistDeleteResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: deletePlaylistScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_playlist_import_status', {
    description:
      'Admin-only read of a playlist import/enrichment status by its original operationId, limited to the initiating actor, client and resource namespace. Requires catalogue:write and catalogue:import. Checks fresh persisted authority and never fetches providers, dispatches work or discloses another namespace or expired terminal receipts.',
    parameters: PlaylistImportStatusInput,
    success: PlaylistImportStatusResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: playlistImportStatusScopes })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('preview_playlist_changes', {
    description:
      'Admin-only read: preview the exact local metadata/membership/order/publication transition without reserving a receipt or applying it. Same complete authority as the proposed command. URL-add/link-sync preview is unavailable until import/status integration; never fetches providers.',
    parameters: PreviewPlaylistChanges,
    success: PlaylistPreviewResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['playlists:write'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

const PlaylistEditHandlers = PlaylistEditToolkit.toLayer(
  Effect.gen(function* () {
    const db = yield* Database
    const store = yield* McpOperationStore
    const musicImport = yield* MusicUrlImport
    const queue = yield* PlaylistEnrichmentQueue

    const apply = (input: LocalPlaylistCommand) =>
      applyPlaylistCommandEffect(input).pipe(
        Effect.provideService(Database, db),
        Effect.provideService(McpOperationStore, store),
        Effect.provideServiceEffect(CommandAuthority, requestAuthority()),
      )

    return {
      get_playlist_for_edit: (input: typeof PlaylistEditInput.Type) =>
        Effect.gen(function* () {
          const authority = yield* requestAuthority()
          yield* authority.checkpoint(['playlists:write'])

          const snapshot = yield* loadPlaylistEditSnapshot(input.playlistId).pipe(
            Effect.provideService(Database, db),
          )

          yield* authority.checkpoint(['playlists:write'])

          const envelope = JSON.stringify({
            structuredContent: snapshot,
            content: [{ type: 'text', text: JSON.stringify(snapshot) }],
          })

          if (new TextEncoder().encode(envelope).byteLength > 230_000)
            return yield* new McpToolError({
              code: 'invalid_input',
              message: 'Playlist snapshot exceeds response budget.',
            })

          return snapshot
        }),
      create_playlist: apply,
      update_playlist: apply,
      add_playlist_tracks: apply,
      remove_playlist_tracks: apply,
      reorder_playlist_tracks: apply,
      publish_playlist: apply,
      unpublish_playlist: apply,
      add_playlist_track_from_url: (input: typeof AddPlaylistTrackFromUrl.Type) =>
        addPlaylistTrackFromUrlEffect(input).pipe(
          Effect.provideService(Database, db),
          Effect.provideService(McpOperationStore, store),
          Effect.provideService(MusicUrlImport, musicImport),
          Effect.provideServiceEffect(CommandAuthority, requestAuthority()),
        ),
      import_playlist_from_url: (input: typeof ImportPlaylistFromUrl.Type) =>
        admitPlaylistImportFromUrlEffect(input).pipe(
          Effect.provideService(Database, db),
          Effect.provideService(McpOperationStore, store),
          Effect.provideService(PlaylistEnrichmentQueue, queue),
          Effect.provideServiceEffect(CommandAuthority, requestAuthority()),
        ),
      sync_playlist_links: (input: typeof SyncPlaylistLinks.Type) =>
        admitSyncPlaylistLinksEffect(input).pipe(
          Effect.provideService(Database, db),
          Effect.provideService(McpOperationStore, store),
          Effect.provideService(PlaylistEnrichmentQueue, queue),
          Effect.provideServiceEffect(CommandAuthority, requestAuthority()),
        ),
      delete_playlist: (input: typeof DeletePlaylist.Type) =>
        applyDeletePlaylistCommandEffect(input).pipe(
          Effect.provideService(Database, db),
          Effect.provideService(McpOperationStore, store),
          Effect.provideServiceEffect(CommandAuthority, requestAuthority()),
        ),
      get_playlist_import_status: (input: typeof PlaylistImportStatusInput.Type) =>
        readPlaylistImportStatusEffect(input).pipe(
          Effect.provideService(Database, db),
          Effect.provideServiceEffect(CommandAuthority, requestAuthority()),
        ),
      preview_playlist_changes: (input: typeof PreviewPlaylistChanges.Type) =>
        Effect.gen(function* () {
          const authority = yield* requestAuthority()
          yield* authority.checkpoint(playlistCommandScopes(input.command))

          const local = yield* Schema.decodeUnknownEffect(LocalPlaylistCommand)(input.command).pipe(
            Effect.mapError(
              () =>
                new McpToolError({
                  code: 'unavailable',
                  message: 'Provider preview requires the import status integration.',
                }),
            ),
          )

          return yield* previewPlaylistCommandEffect(local).pipe(
            Effect.provideService(Database, db),
            Effect.provideService(CommandAuthority, authority),
          )
        }),
    }
  }),
)

const MusicUrlImportRuntime = MusicUrlImportLayer.pipe(
  Layer.provide(
    MusicImportExecutionAuthorityLayer.pipe(
      Layer.provide(MusicImportCommandsLayer.pipe(Layer.provide(McpAuthorizationLive))),
      Layer.provide(McpAuthorizationLive),
    ),
  ),
  Layer.provide(
    MusicImportArtworkLayer.pipe(
      Layer.provide(Layer.unwrap(Effect.map(Database, (db) => McpArtworkStoreLayer(db.$client)))),
    ),
  ),
)

export const PlaylistEditHandlersLayer = PlaylistEditHandlers.pipe(
  Layer.provide(MusicUrlImportRuntime),
)
