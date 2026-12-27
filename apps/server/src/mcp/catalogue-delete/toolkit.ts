import { Effect, type Schema } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { Database } from '@/db/layer'

import { McpPermission } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import { McpOperationStore } from '../operations/store'
import { applyCatalogueDeleteCommandEffect } from './apply'
import { requestCatalogueDeleteAuthority } from './authority'
import {
  catalogueDeleteScopes,
  DeleteCatalogueEntityInput,
  DeleteCatalogueEntityResult,
  GetCatalogueEntityForEditInput,
  GetCatalogueEntityForEditResult,
} from './contracts'
import { readCatalogueEntityForEditEffect } from './read'

const deleteTool = <Name extends string>(name: Name, description: string) =>
  Tool.make(name, {
    description,
    parameters: DeleteCatalogueEntityInput,
    success: DeleteCatalogueEntityResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: catalogueDeleteScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true)

const deleteSuffix =
  'Requires admin and catalogue:read + catalogue:delete, a new UUIDv4 requestId and the observed expectedRevision from get_music_entity_for_edit. Authorized identical retries replay the original deletion for 24 hours after the row is gone; changed payloads and stale revisions conflict, and fresh keys on missing rows return not_found. Does not delete unrelated catalogue entities or storage objects.'

export const CatalogueDeleteToolkit = Toolkit.make(
  Tool.make('get_music_entity_for_edit', {
    description:
      'Admin-only read of one catalogue artist, album, track or label for guarded deletion. Requires catalogue:read and catalogue:delete. Returns stable ID, name, slug and persisted revision to supply as expectedRevision. Read-only; no reservation, provider call, receipt or write.',
    parameters: GetCatalogueEntityForEditInput,
    success: GetCatalogueEntityForEditResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: catalogueDeleteScopes })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  deleteTool(
    'delete_artist',
    `Admin-only destructive deletion of one catalogue artist. Refuses with conflict while linked recording credits restrict deletion; does not detach or erase them. Removes only the artist, its links, entity labels, resolved source identities and cascading memberships, and invalidates affected album/track names and label revisions. ${deleteSuffix}`,
  ),
  deleteTool(
    'delete_album',
    `Admin-only destructive deletion of one catalogue album. Refuses with conflict while posts reference it. Removes only the album, its links, entity labels, resolved source identities, recording credits under that album and cascading memberships; clears albumId on its tracks and invalidates affected track and label revisions. Never deletes tracks, artists, labels or authored post references. ${deleteSuffix}`,
  ),
  deleteTool(
    'delete_track',
    `Admin-only destructive deletion of one catalogue track. Refuses with conflict while posts reference it. Removes only the track, its links, entity labels, resolved source identities, recording credits under that track and cascading playlist/artist memberships, and increments affected playlist revisions. Never deletes albums, artists, playlists or authored post references. ${deleteSuffix}`,
  ),
  deleteTool(
    'delete_label',
    `Admin-only destructive deletion of one catalogue label. Refuses with conflict while releases belong to it. Removes only the label, its links, entity labels, creator memberships and cascading artist/album affiliations, and invalidates affected artist and album revisions. Never deletes releases, artists or albums. ${deleteSuffix}`,
  ),
)

export const CatalogueDeleteHandlersLayer = CatalogueDeleteToolkit.toLayer(
  Effect.gen(function* () {
    const db = yield* Database
    const store = yield* McpOperationStore

    const run = <A, E>(
      effect: Effect.Effect<A, E, Database | McpOperationStore | CommandAuthority>,
    ) =>
      effect.pipe(
        Effect.provideService(Database, db),
        Effect.provideService(McpOperationStore, store),
        Effect.provideServiceEffect(CommandAuthority, requestCatalogueDeleteAuthority()),
      )

    const remove = (entityType: 'artist' | 'album' | 'track' | 'label') =>
      Effect.fn(`CatalogueDelete.${entityType}`)(function* (input: Schema.Json) {
        return yield* run(applyCatalogueDeleteCommandEffect(entityType, input))
      })

    return {
      get_music_entity_for_edit: Effect.fn('CatalogueDelete.readTool')(function* (
        input: Schema.Json,
      ) {
        return yield* run(readCatalogueEntityForEditEffect(input))
      }),
      delete_artist: remove('artist'),
      delete_album: remove('album'),
      delete_track: remove('track'),
      delete_label: remove('label'),
    }
  }),
)
