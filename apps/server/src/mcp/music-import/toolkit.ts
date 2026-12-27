import { Clock, Effect, Layer, Schema } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpAuthorizationLive, McpPermission } from '@/mcp/authorization'
import { EditorialToolError, EndpointIdentity, McpToolError } from '@/mcp/contracts'
import { EditorialMcpConfig } from '@/mcp/editorial'

import { MusicImportArtworkLayer } from './artwork'
import {
  CreateAlbumInput,
  CreateArtistInput,
  CreateLabelInput,
  CreateTrackInput,
  ImportMusicUrlInput,
  MusicImportCommandsLayer,
} from './commands'
import { MusicManualCreateResult } from './contracts'
import { MusicImportExecutionAuthorityLayer } from './execution-authority'
import { MusicManualCreate, MusicManualCreateLayer } from './manual-create'
import {
  musicImportScopes,
  MusicImportResult,
  MusicUrlImport,
  MusicUrlImportLayer,
} from './service'

const output = Schema.Struct({ endpoint: EndpointIdentity, import: MusicImportResult })

const failure = Schema.Union([EditorialToolError, McpToolError])

const parameters = Schema.Struct({
  ...ImportMusicUrlInput.fields,
  expectedType: Schema.optionalKey(Schema.Literals(['artist', 'album', 'track'])),
})

export const MusicImportToolkit = Toolkit.make(
  Tool.make('import_music_url', {
    description:
      'Import one exact artist, album or track URL into the GBFM catalogue. Admin plus catalogue:write catalogue:import providers:read required. Playlist imports are not enabled. Supply one UUIDv4 requestId and explicit artworkDelivery. Retrying identical input and requestId preserves original created/reused catalogue evidence and resumes recoverable artwork. Never substitute a similarly named release. Catalogue receipt is distinct from latest artwork phase; pending/uploading/association_pending is not delivery. No automatic background completion is promised. After timeout use the same input, never a fresh requestId. Expired keys never import again. No provider-account writes.',
    parameters,
    success: output,
    failure,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: musicImportScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, true)
    .annotate(Tool.Strict, true),
  Tool.make('get_music_import_status', {
    description:
      'Inspect the original scoped music-import receipt and current artwork phase using exactly the original requestId and import input. Same admin/scopes as import. Does not fetch providers, upload artwork or create catalogue records. A missing receipt is not proof an interrupted preparation failed. Resume incomplete artwork with import_music_url and identical input. Expired keys never import again.',
    parameters,
    success: output,
    failure,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: musicImportScopes })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const MusicImportHandlersLayer = MusicImportToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* MusicUrlImport
    const endpoint = yield* EditorialMcpConfig

    const apply = Effect.fn('MusicImport.tool')(function* (
      input: typeof ImportMusicUrlInput.Type,
      mode: 'import' | 'status',
    ) {
      return { endpoint, import: yield* service.execute(input, mode) }
    })

    return {
      import_music_url: (input) => apply(input, 'import'),
      get_music_import_status: (input) => apply(input, 'status'),
    }
  }),
)

export const MusicImportHandlersLive = MusicImportHandlersLayer.pipe(
  Layer.provide(
    MusicUrlImportLayer.pipe(
      Layer.provide(
        MusicImportExecutionAuthorityLayer.pipe(
          Layer.provide(MusicImportCommandsLayer.pipe(Layer.provide(McpAuthorizationLive))),
          Layer.provide(McpAuthorizationLive),
        ),
      ),
      Layer.provide(MusicImportArtworkLayer),
    ),
  ),
)

const manualCreate = <Name extends string, Input extends Schema.Constraint>(
  name: Name,
  parameters: Input,
  description: string,
) =>
  Tool.make(name, {
    description,
    parameters,
    success: MusicManualCreateResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['catalogue:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true)

export const MusicManualCreateToolkit = Toolkit.make(
  manualCreate(
    'create_artist',
    CreateArtistInput,
    'Create one shared catalogue artist from an admin-attested name and slug, with optional bio, image reference and genres. Requires admin and catalogue:write. Supply a new UUIDv4 requestId; identical retries within 24 hours replay the original created record, changed payloads conflict, and expired keys never create again. No ownership claim, publication, provider fetch or artwork upload.',
  ),
  manualCreate(
    'create_album',
    CreateAlbumInput,
    'Create one shared catalogue album from an admin-attested title and slug, optionally ordering existing artistIds, a canonical UTC releaseDate, cover image reference, genres and albumType. Requires admin and catalogue:write. UUIDv4 requestId retries replay the original created result for 24 hours; changed payloads conflict and stale/existing dependencies fail without partial writes. No ownership claim, publication, provider fetch or artwork upload.',
  ),
  manualCreate(
    'create_track',
    CreateTrackInput,
    'Create one shared catalogue track from an admin-attested title and slug, optionally ordering existing artistIds, cover image reference, existing albumId or null and trackNumber. Requires admin and catalogue:write. UUIDv4 requestId retries replay the original created result for 24 hours; changed payloads conflict and stale/existing dependencies fail without partial writes. No ownership claim, publication, provider fetch or artwork upload.',
  ),
  manualCreate(
    'create_label',
    CreateLabelInput,
    'Create one shared catalogue label from admin-attested name, slug and canonical Markdown content, with optional description, image references, tags and genres. Requires admin and catalogue:write. Actor attribution is audit-only and never grants creator release-management authority. UUIDv4 requestId retries replay the original created result for 24 hours; changed payloads conflict and expired keys never create again. No publication, provider fetch or artwork upload.',
  ),
)

export const MusicManualCreateHandlersLayer = MusicManualCreateToolkit.toLayer(
  Effect.gen(function* () {
    const service = yield* MusicManualCreate
    const config = yield* EditorialMcpConfig

    const create = Effect.fn('MusicManualCreate.tool')(function* (
      operation: 'create_artist' | 'create_album' | 'create_track' | 'create_label',
      input: Schema.Json,
    ) {
      const now = yield* Clock.currentTimeMillis
      const result = yield* service.execute({ operation, input }, config.resourceUrl, now)

      return yield* Schema.decodeUnknownEffect(MusicManualCreateResult)({ result }).pipe(
        Effect.mapError(
          () =>
            new McpToolError({
              code: 'unavailable',
              message: 'Music creation receipt unavailable; retry the identical request.',
            }),
        ),
      )
    })

    return {
      create_artist: (input) => create('create_artist', input),
      create_album: (input) => create('create_album', input),
      create_track: (input) => create('create_track', input),
      create_label: (input) => create('create_label', input),
    }
  }),
)

export const MusicManualCreateHandlersLive = MusicManualCreateHandlersLayer.pipe(
  Layer.provide(
    MusicManualCreateLayer.pipe(
      Layer.provide(MusicImportCommandsLayer.pipe(Layer.provide(McpAuthorizationLive))),
    ),
  ),
)
