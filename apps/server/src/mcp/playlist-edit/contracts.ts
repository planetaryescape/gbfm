import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Match, Schema } from 'effect'

const Id = Schema.NonEmptyString.check(Schema.isMaxLength(200))

const RequestId = Schema.String.check(Schema.isUUID(4))

export const PlaylistRevision = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
)

const Title = Schema.NonEmptyString.check(Schema.isMaxLength(500), Schema.isPattern(/\S/))

const Slug = Schema.NonEmptyString.check(Schema.isMaxLength(200))

const Description = Schema.NullOr(Schema.String.check(Schema.isMaxLength(2000)))

const Url = Schema.NonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value)

      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password
    } catch {
      return false
    }
  }),
)

const TrackIds = Schema.Array(Id).check(
  Schema.isMaxLength(500),
  Schema.makeFilter((ids) => new Set(ids).size === ids.length),
)

const TrackChanges = TrackIds.check(Schema.isMinLength(1), Schema.isMaxLength(100))

/** Publication and actor fields are deliberately absent from metadata commands. */
export const PlaylistMetadata = Schema.Struct({
  title: Title,
  slug: Slug,
  description: Description,
  coverImageUrl: Schema.NullOr(Url),
})

const identity = { requestId: RequestId }

const target = { ...identity, playlistId: Id, expectedRevision: PlaylistRevision }

export const CreatePlaylist = Schema.Struct({
  operation: Schema.Literal('create_playlist'),
  ...identity,
  metadata: PlaylistMetadata,
})

export const UpdatePlaylist = Schema.Struct({
  operation: Schema.Literal('update_playlist'),
  ...target,
  metadata: Schema.Struct({
    title: Schema.optionalKey(Title),
    slug: Schema.optionalKey(Slug),
    description: Schema.optionalKey(Description),
    coverImageUrl: Schema.optionalKey(Schema.NullOr(Url)),
  }).check(Schema.makeFilter((patch) => Object.keys(patch).length > 0)),
})

export const AddPlaylistTracks = Schema.Struct({
  operation: Schema.Literal('add_playlist_tracks'),
  ...target,
  trackIds: TrackChanges,
})

export const RemovePlaylistTracks = Schema.Struct({
  operation: Schema.Literal('remove_playlist_tracks'),
  ...target,
  trackIds: TrackChanges,
})

export const ReorderPlaylistTracks = Schema.Struct({
  operation: Schema.Literal('reorder_playlist_tracks'),
  ...target,
  trackIds: TrackIds,
})

export const PublishPlaylist = Schema.Struct({
  operation: Schema.Literal('publish_playlist'),
  ...target,
})

export const UnpublishPlaylist = Schema.Struct({
  operation: Schema.Literal('unpublish_playlist'),
  ...target,
})

export const DeletePlaylist = Schema.Struct({
  operation: Schema.Literal('delete_playlist'),
  ...target,
})

export const deletePlaylistScopes: ReadonlyArray<McpScope> = ['playlists:write', 'playlists:delete']

export const AddPlaylistTrackFromUrl = Schema.Struct({
  operation: Schema.Literal('add_playlist_track_from_url'),
  ...target,
  url: Url,
})

export const ImportPlaylistFromUrl = Schema.Struct({
  operation: Schema.Literal('import_playlist_from_url'),
  requestId: RequestId,
  url: Url,
  itemLimit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 }))),
  overwritePolicy: Schema.optionalKey(Schema.Literals(['preserve', 'replace_members'])),
})

export const SyncPlaylistLinks = Schema.Struct({
  operation: Schema.Literal('sync_playlist_links'),
  ...target,
})

export const playlistProviderCommandScopes: ReadonlyArray<McpScope> = [
  'playlists:write',
  'catalogue:write',
  'catalogue:import',
  'providers:read',
]

/** Provider-free desired-state planning; URL-add and sync need the import owner's contract. */
export const LocalPlaylistCommand = Schema.Union([
  CreatePlaylist,
  UpdatePlaylist,
  AddPlaylistTracks,
  RemovePlaylistTracks,
  ReorderPlaylistTracks,
  PublishPlaylist,
  UnpublishPlaylist,
])

export type LocalPlaylistCommand = typeof LocalPlaylistCommand.Type

export const PlaylistCommand = Schema.Union([
  LocalPlaylistCommand,
  AddPlaylistTrackFromUrl,
  SyncPlaylistLinks,
])

export type PlaylistCommand = typeof PlaylistCommand.Type

/** Preview inherits the proposed command's complete authority; it does not acquire a receipt. */
export const PreviewPlaylistChanges = Schema.Struct({
  operation: Schema.Literal('preview_playlist_changes'),
  command: PlaylistCommand,
})

export const playlistCommandScopes = (command: PlaylistCommand): ReadonlyArray<McpScope> =>
  Match.value(command.operation).pipe(
    Match.when('publish_playlist', () => ['playlists:write', 'playlists:publish'] as const),
    Match.when('unpublish_playlist', () => ['playlists:write', 'playlists:publish'] as const),
    Match.when('add_playlist_track_from_url', () => playlistProviderCommandScopes),
    Match.when('sync_playlist_links', () => playlistProviderCommandScopes),
    Match.when('create_playlist', () => ['playlists:write'] as const),
    Match.when('update_playlist', () => ['playlists:write'] as const),
    Match.when('add_playlist_tracks', () => ['playlists:write'] as const),
    Match.when('remove_playlist_tracks', () => ['playlists:write'] as const),
    Match.when('reorder_playlist_tracks', () => ['playlists:write'] as const),
    Match.exhaustive,
  )

/** Use at every incoming boundary: never strip a hidden publication/actor field silently. */
export const decodePlaylistCommand = Schema.decodeUnknownEffect(PlaylistCommand, {
  onExcessProperty: 'error',
})

export const PlaylistCommandResult = Schema.Struct({
  playlistId: Id,
  revision: PlaylistRevision,
  changed: Schema.Boolean,
  membershipCount: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 500 })),
  operationId: Schema.String,
  replayed: Schema.Boolean,
})

const PlannedState = Schema.Struct({
  metadata: PlaylistMetadata,
  publishedAt: Schema.NullOr(Schema.Int),
  members: Schema.Array(Schema.Struct({ trackId: Id, position: Schema.Int, addedAt: Schema.Int })),
})

export const PlaylistEditInput = Schema.Struct({ playlistId: Id })

export const PlaylistEditSnapshot = Schema.Struct({
  playlistId: Id,
  revision: PlaylistRevision,
  ...PlannedState.fields,
})

export const PlaylistPreviewResult = Schema.Struct({
  operation: Schema.String,
  playlistId: Schema.NullOr(Id),
  expectedRevision: Schema.NullOr(PlaylistRevision),
  revision: PlaylistRevision,
  changed: Schema.Boolean,
  before: Schema.NullOr(PlannedState),
  after: PlannedState,
})

export const PlaylistDeleteResult = Schema.Struct({
  playlistId: Id,
  deleted: Schema.Literal(true),
  revision: PlaylistRevision,
  operationId: Schema.String,
  replayed: Schema.Boolean,
})

export const PlaylistUrlAddResult = Schema.Struct({
  ...PlaylistCommandResult.fields,
  trackId: Id,
  trackDisposition: Schema.Literals(['created', 'reused']),
  importOperationId: Schema.String,
  acceptanceOperationId: Schema.String,
  completion: Schema.Literal('completed'),
})

const OperationId = Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/))

const Count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const StatusAttemptId = Schema.String.check(Schema.isUUID(4))

export const playlistImportStatusScopes: ReadonlyArray<McpScope> = [
  'catalogue:write',
  'catalogue:import',
]

export const PlaylistImportStatusInput = Schema.Struct({ operationId: OperationId })

export const PlaylistProviderAcceptanceResult = Schema.Struct({
  operationId: OperationId,
  status: Schema.Literal('accepted'),
  replayed: Schema.Boolean,
  mode: Schema.Literals(['import', 'sync']),
  sourceKey: Schema.NonEmptyString.check(Schema.isMaxLength(300)),
  playlistId: Schema.NullOr(Id),
  playlistRevision: Schema.NullOr(PlaylistRevision),
})

export const PlaylistImportStatusResult = Schema.Struct({
  operationId: OperationId,
  phase: Schema.Literals([
    'importing',
    'enrichment_pending',
    'enriching',
    'completed',
    'partial',
    'failed',
    'interrupted',
    'retired',
  ]),
  revision: PlaylistRevision,
  playlistId: Schema.NullOr(Id),
  playlistRevision: Schema.NullOr(PlaylistRevision),
  importedProcessed: Count,
  importFailed: Count,
  importedTotal: Schema.NullOr(Count),
  enrichmentProcessed: Count,
  enrichmentFailed: Count,
  enrichmentTotal: Schema.NullOr(Count),
  failureCode: Schema.NullOr(
    Schema.Literals([
      'provider_unavailable',
      'source_changed',
      'authority_denied',
      'target_changed',
      'status_unavailable',
      'interrupted',
    ]),
  ),
  terminalAt: Schema.NullOr(Count),
  dispatchState: Schema.Literals(['none', 'pending', 'sent']),
  dispatchAttempts: Count,
  nextDispatchAt: Schema.NullOr(Count),
  dispatchedAt: Schema.NullOr(Count),
  attemptId: Schema.NullOr(StatusAttemptId),
  generation: Count,
  leaseUntil: Schema.NullOr(Count),
  cursorPosition: Schema.NullOr(Count),
  cursorTrackId: Schema.NullOr(StatusAttemptId),
})
