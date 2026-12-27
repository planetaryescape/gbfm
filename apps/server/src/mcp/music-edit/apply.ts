import { Clock, Effect, Option, Schema } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { Database } from '@/db/layer'

import { McpPermission } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import { McpOperationStore } from '../operations/store'
import { MusicEditCommand, MusicEditId, MusicRevision } from './commands'
import { createMusicEditExecutor } from './executor'

const MusicEditOperation = Schema.Literals([
  'update_music_metadata',
  'set_music_genres',
  'set_album_type',
  'set_track_album',
  'set_artist_credit',
  'remove_artist_credit',
  'set_label_affiliation',
  'remove_label_affiliation',
])

const MusicEditTarget = Schema.Struct({
  entityType: Schema.Literals(['artist', 'album', 'track', 'label']),
  entityId: MusicEditId,
})

const MusicEditReceipt = Schema.Struct({
  status: Schema.Literals(['applied', 'replayed']),
  operationId: Schema.String,
  createdAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  expiresAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  outcome: Schema.Struct({
    result: Schema.Struct({
      operation: MusicEditOperation,
      ...MusicEditTarget.fields,
      field: Schema.Literals(['metadata', 'genres', 'albumType', 'albumId', 'credits', 'labelIds']),
      after: Schema.Json,
      changed: Schema.Boolean,
    }),
    revision: Schema.Struct({
      ...MusicEditTarget.fields,
      revision: MusicRevision,
    }),
    access: MusicEditTarget,
  }),
})

const MusicEditFailure = Schema.Struct({
  status: Schema.Literals([
    'conflict',
    'not_found',
    'expired',
    'access_denied',
    'invalid_input',
    'unavailable',
  ]),
})

export const MusicEditApplyInput = MusicEditCommand

export const MusicEditApplyResult = Schema.Struct({
  result: Schema.Union([MusicEditReceipt, MusicEditFailure]),
})

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Music edit receipt unavailable; retry the identical request.',
  })

export const MusicEditApplyToolkit = Toolkit.make(
  Tool.make('apply_metadata_changes', {
    description:
      'Apply one supported music metadata, genre, album-type, track-album, artist-credit or label-affiliation change to an existing artist, album, track or label. Admin and catalogue:write required. Supply a new UUIDv4 requestId, the observed expectedRevision and exact references returned by preview_metadata_changes. Explicit null clears nullable fields; omitted metadata keys are preserved. Identity, slugs, ownership, publication, content and managed artwork are never edited. Stale revisions and changed payloads conflict; identical retries replay the original committed result for 24 hours; expired keys never write again.',
    parameters: MusicEditApplyInput,
    success: MusicEditApplyResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['catalogue:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const MusicEditApplyHandlersLayer = MusicEditApplyToolkit.toLayer(
  Effect.gen(function* () {
    const db = yield* Database
    const store = yield* McpOperationStore

    const apply = Effect.fn('MusicEdit.applyTool')(function* (raw: Schema.Json) {
      const authority = yield* Effect.serviceOption(CommandAuthority)

      if (Option.isNone(authority))
        return yield* new McpToolError({
          code: 'access_denied',
          message: 'Music command authority required.',
        })

      const now = yield* Clock.currentTimeMillis

      const result = yield* createMusicEditExecutor((scopes) => authority.value.checkpoint(scopes))
        .apply(raw, now)
        .pipe(Effect.provideService(Database, db), Effect.provideService(McpOperationStore, store))

      return yield* Schema.decodeUnknownEffect(MusicEditApplyResult)({ result }).pipe(
        Effect.mapError(unavailable),
      )
    })

    return { apply_metadata_changes: apply }
  }),
)
