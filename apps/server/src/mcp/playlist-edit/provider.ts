import { type SQL, sql } from 'drizzle-orm'
import { Effect, Option, Schema } from 'effect'

import { Database } from '@/db/layer'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import type { PlaylistAcceptedIntent } from '@/services/playlist-import-status/accepted-intent'
import type { PlaylistProviderAdmissionResult } from '@/services/playlist-import-status/admission'
import { admitPlaylistProviderCommand } from '@/services/playlist-import-status/admission'

import { McpToolError } from '../contracts'
import {
  ImportPlaylistFromUrl,
  PlaylistProviderAcceptanceResult,
  SyncPlaylistLinks,
} from './contracts'

const invalid = (message: string) => new McpToolError({ code: 'invalid_input', message })

const conflict = (message: string) => new McpToolError({ code: 'conflict', message })

const PlaylistRevision = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
)

const playlistRevision = Schema.Struct({ revision: PlaylistRevision })

const linkRow = Schema.Struct({
  platform: Schema.String.check(Schema.isMaxLength(32)),
  url: Schema.String.check(Schema.isMaxLength(2048)),
  metadata: Schema.NullOr(Schema.String),
})

const linkRows = Schema.Array(linkRow).check(Schema.isMaxLength(33))

const linkMetadata = Schema.fromJsonString(
  Schema.Struct({ confidence: Schema.optionalKey(Schema.String) }),
)

const decodeAcceptance = (value: PlaylistProviderAdmissionResult) =>
  Schema.decodeUnknownEffect(PlaylistProviderAcceptanceResult)(value).pipe(
    Effect.mapError(
      () => new McpToolError({ code: 'unavailable', message: 'Playlist acceptance unavailable.' }),
    ),
  )

export const admitPlaylistImportFromUrlEffect = Effect.fn('playlist.admitImportFromUrl')(function* (
  raw: typeof ImportPlaylistFromUrl.Type,
) {
  const command = yield* Schema.decodeUnknownEffect(ImportPlaylistFromUrl, {
    onExcessProperty: 'error',
  })(raw).pipe(Effect.mapError(() => invalid('Invalid playlist import command.')))

  const source = yield* parseMusicSource(command.url, 'playlist').pipe(
    Effect.mapError(() => invalid('Playlist import requires a valid playlist URL.')),
  )

  if (source.platform !== 'spotify' || source.sourceEntityType !== 'playlist')
    return yield* invalid('Playlist import currently supports exact Spotify playlist URLs only.')

  const intent: PlaylistAcceptedIntent = {
    mode: 'import',
    sourceKey: source.sourceKey,
    targetPlaylistId: null,
    targetRevision: null,
    itemLimit: command.itemLimit ?? 500,
    pageLimit: 50,
    overwritePolicy: command.overwritePolicy ?? 'preserve',
    initialCursorOffset: 0,
  }

  const result = yield* admitPlaylistProviderCommand({
    operation: 'import_playlist_from_url',
    requestId: command.requestId,
    normalizedInput: {
      operation: 'import_playlist_from_url',
      sourceKey: source.sourceKey,
      itemLimit: intent.itemLimit,
      pageLimit: intent.pageLimit,
      overwritePolicy: intent.overwritePolicy,
      initialCursorOffset: intent.initialCursorOffset,
    },
    prepareIntent: () => Effect.succeed({ intent }),
  })

  return yield* decodeAcceptance(result)
})

const loadSyncIntent = (
  command: typeof SyncPlaylistLinks.Type,
): Effect.Effect<
  { readonly intent: PlaylistAcceptedIntent; readonly extraGuard: SQL },
  McpToolError,
  Database
> =>
  Effect.gen(function* () {
    const db = yield* Database

    const row = yield* Effect.tryPromise({
      try: () => db.get(sql`SELECT revision FROM music_playlists WHERE id=${command.playlistId}`),
      catch: () =>
        new McpToolError({ code: 'unavailable', message: 'Playlist observation unavailable.' }),
    })

    if (row === undefined)
      return yield* new McpToolError({ code: 'not_found', message: 'Playlist not found.' })

    const observed = yield* Schema.decodeUnknownEffect(playlistRevision)(row).pipe(
      Effect.mapError(
        () => new McpToolError({ code: 'unavailable', message: 'Playlist state unavailable.' }),
      ),
    )

    if (observed.revision !== command.expectedRevision)
      return yield* conflict('Playlist revision changed.')

    const rawLinks = yield* Effect.tryPromise({
      try: () =>
        db.all(sql`SELECT platform,url,metadata FROM music_entity_links
          WHERE entity_type='playlist' AND entityId=${command.playlistId} AND status='verified'
          ORDER BY verifiedAt IS NULL,verifiedAt,scrapedAt IS NULL,scrapedAt,createdAt,id LIMIT 33`),
      catch: () =>
        new McpToolError({ code: 'unavailable', message: 'Playlist links unavailable.' }),
    })

    const links = yield* Schema.decodeUnknownEffect(linkRows)(rawLinks).pipe(
      Effect.mapError(
        () => new McpToolError({ code: 'unavailable', message: 'Playlist links unavailable.' }),
      ),
    )

    let exact: (typeof links)[number] | undefined

    for (const link of links) {
      if (link.metadata === null) continue
      const decoded = Schema.decodeUnknownOption(linkMetadata)(link.metadata)

      if (Option.isNone(decoded))
        return yield* new McpToolError({
          code: 'unavailable',
          message: 'Playlist link metadata unavailable.',
        })

      if (decoded.value.confidence === 'exact_source') {
        exact = link
        break
      }
    }

    if (exact === undefined) return yield* conflict('Playlist has no exact source link to sync.')

    if (exact.platform !== 'spotify')
      return yield* invalid('Playlist sync currently supports exact Spotify source links only.')

    const source = yield* parseMusicSource(exact.url, 'playlist').pipe(
      Effect.mapError(() =>
        conflict('Playlist exact source URL is not a supported playlist link.'),
      ),
    )

    if (source.platform !== 'spotify')
      return yield* invalid('Playlist sync currently supports exact Spotify source links only.')

    const identity = yield* Effect.tryPromise({
      try: () =>
        db.get(sql`SELECT 1 AS ok FROM music_source_identities
          WHERE source_key=${source.sourceKey} AND state='resolved'
            AND entity_type='playlist' AND entity_id=${command.playlistId}`),
      catch: () =>
        new McpToolError({ code: 'unavailable', message: 'Playlist source identity unavailable.' }),
    })

    if (identity === undefined)
      return yield* conflict('Playlist exact source identity is not resolved to this playlist.')

    const extraGuard = sql`EXISTS (SELECT 1 FROM music_playlists
        WHERE id=${command.playlistId} AND revision=${command.expectedRevision})
      AND EXISTS (SELECT 1 FROM music_entity_links
        WHERE entity_type='playlist' AND entityId=${command.playlistId} AND platform='spotify'
          AND url=${exact.url} AND status='verified'
          AND json_valid(metadata) AND json_extract(metadata,'$.confidence')='exact_source')
      AND EXISTS (SELECT 1 FROM music_source_identities
        WHERE source_key=${source.sourceKey} AND state='resolved'
          AND entity_type='playlist' AND entity_id=${command.playlistId})`

    return {
      intent: {
        mode: 'sync',
        sourceKey: source.sourceKey,
        targetPlaylistId: command.playlistId,
        targetRevision: command.expectedRevision,
        itemLimit: 500,
        pageLimit: 50,
        overwritePolicy: 'refresh_links',
        initialCursorOffset: 0,
      },
      extraGuard,
    }
  })

export const admitSyncPlaylistLinksEffect = Effect.fn('playlist.admitSyncLinks')(function* (
  raw: typeof SyncPlaylistLinks.Type,
) {
  const command = yield* Schema.decodeUnknownEffect(SyncPlaylistLinks, {
    onExcessProperty: 'error',
  })(raw).pipe(Effect.mapError(() => invalid('Invalid playlist sync command.')))

  const db = yield* Database

  const result = yield* admitPlaylistProviderCommand({
    operation: 'sync_playlist_links',
    requestId: command.requestId,
    normalizedInput: {
      operation: 'sync_playlist_links',
      playlistId: command.playlistId,
      expectedRevision: command.expectedRevision,
    },
    prepareIntent: () => loadSyncIntent(command).pipe(Effect.provideService(Database, db)),
  })

  return yield* decodeAcceptance(result)
})
