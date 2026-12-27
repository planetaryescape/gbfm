import { eq, sql } from 'drizzle-orm'
import { Context, Effect, Layer } from 'effect'

import { Database, type DatabaseClient } from '@/db/layer'
import {
  musicPlaylistsTable,
  musicTracksTable,
  type SelectMusicPlaylist,
} from '@/db/music-entity.schema'
import { DatabaseError, getErrorMessage } from '@/errors'
import type { SpotifyImportPlaylist, SpotifyImportTrack } from '@/services/spotify.service'
import { toSlug } from '@/services/to-slug'

import { MusicIdentityBusy, MusicIdentityInvalidSnapshot } from './canonical-music-identity/errors'
import { parseMusicSource } from './canonical-music-identity/music-source'
import {
  CanonicalMusicIdentityRepository,
  ClaimResult,
  type EntityRecord,
} from './canonical-music-identity/repository'
import { uniqueSlug } from './music-entity/shared'
import type { ScrapedLink } from './music-link-scraper.service'

export type SpotifyImportEntityType = 'track' | 'playlist'

export const canonicalSpotifyImportResolverName = (
  entityType: SpotifyImportEntityType,
  url: string,
): string => `spotify-import:${entityType}:${url}`

export type ResolvedSpotifyTrack = {
  readonly trackId: string
  readonly created: boolean
}

export interface SpotifyImportResolverContract {
  readonly resolveTrack: (
    track: SpotifyImportTrack,
  ) => Effect.Effect<ResolvedSpotifyTrack, DatabaseError>
  readonly resolvePlaylist: (
    playlist: SpotifyImportPlaylist,
    coverImageUrl: string | null,
    curatorId: string | null | undefined,
  ) => Effect.Effect<SelectMusicPlaylist, DatabaseError>
}

export class SpotifyImportResolver extends Context.Service<
  SpotifyImportResolver,
  SpotifyImportResolverContract
>()('SpotifyImportResolver') {}

const resolveCanonicalImport = Effect.fnUntraced(function* (input: {
  readonly db: DatabaseClient
  readonly entityType: SpotifyImportEntityType
  readonly url: string
  readonly externalId: string
  readonly record: (id: string) => EntityRecord
  readonly linkMetadata: ScrapedLink['metadata']
  readonly slug: () => Promise<string>
}) {
  const source = yield* parseMusicSource(input.url, input.entityType)

  if (source.platform !== 'spotify' || source.externalId !== input.externalId)
    return yield* new MusicIdentityInvalidSnapshot({ message: 'Spotify import source mismatch' })

  const repository = new CanonicalMusicIdentityRepository(input.db)
  const table = sql.identifier(input.entityType === 'track' ? 'music_tracks' : 'music_playlists')
  const owner = crypto.randomUUID()
  let owned = false

  for (let attempt = 0; attempt < 40; attempt++) {
    yield* repository.lookup(source)
    const claim = yield* repository.claim(source, owner, new Date(), 30_000)

    if (ClaimResult.$is('resolved')(claim)) {
      if (claim.reference.entityType !== input.entityType)
        return yield* new MusicIdentityInvalidSnapshot({
          message: 'Spotify import type mismatch',
        })

      const target = yield* Effect.tryPromise({
        try: () => input.db.get(sql`SELECT 1 FROM ${table} WHERE id=${claim.reference.entityId}`),
        catch: (cause) =>
          new DatabaseError({
            message: `Failed to read Spotify identity: ${getErrorMessage(cause)}`,
            operation: 'select',
            table: input.entityType === 'track' ? 'music_tracks' : 'music_playlists',
          }),
      })

      if (!target)
        return yield* new MusicIdentityInvalidSnapshot({
          message: 'Spotify import target is unavailable',
        })

      return { entityId: claim.reference.entityId, created: false }
    }

    if (ClaimResult.$is('owned')(claim)) {
      owned = true
      break
    }

    yield* Effect.sleep('25 millis')
  }

  if (!owned) return yield* new MusicIdentityBusy({ retryAfterMs: 30_000 })

  return yield* Effect.gen(function* () {
    const candidates = yield* repository.legacyCandidates(source, input.entityType)

    let existing: string | undefined

    for (const candidate of candidates) {
      const parsed = yield* parseMusicSource(candidate.url, input.entityType).pipe(
        Effect.catchTag('MusicSourceInvalid', () => Effect.succeed(undefined)),
      )

      if (!parsed || parsed.sourceKey !== source.sourceKey) continue

      const target = yield* Effect.tryPromise({
        try: () => input.db.get(sql`SELECT 1 FROM ${table} WHERE id=${candidate.entityId}`),
        catch: (cause) =>
          new DatabaseError({
            message: `Failed to read Spotify identity: ${getErrorMessage(cause)}`,
            operation: 'select',
            table: input.entityType === 'track' ? 'music_tracks' : 'music_playlists',
          }),
      })

      if (target) {
        existing = candidate.entityId
        break
      }
    }

    if (existing !== undefined) {
      const now = new Date()

      const adopted = yield* repository.commit({
        ownedSources: [source],
        allSources: [source],
        reference: { entityType: input.entityType, entityId: existing },
        links: [],
        ownerToken: owner,
        scrapedAt: now,
        now,
      })

      if (!adopted) return yield* new MusicIdentityBusy({ retryAfterMs: 30_000 })

      return { entityId: existing, created: false }
    }

    const entityId = crypto.randomUUID()
    const record = input.record(entityId)

    const slug = yield* Effect.tryPromise({
      try: input.slug,
      catch: (cause) =>
        new DatabaseError({
          message: `Failed to allocate Spotify slug: ${getErrorMessage(cause)}`,
          operation: 'select',
          table: input.entityType === 'track' ? 'music_tracks' : 'music_playlists',
        }),
    })

    const now = new Date()

    const committed = yield* repository.commit({
      ownedSources: [source],
      allSources: [source],
      reference: { entityType: input.entityType, entityId },
      entity: record,
      slug,
      links: [
        {
          platform: 'spotify',
          url: source.canonicalUrl,
          scrapedAt: now,
          metadata: input.linkMetadata,
        },
      ],
      ownerToken: owner,
      scrapedAt: now,
      now,
    })

    if (!committed) return yield* new MusicIdentityBusy({ retryAfterMs: 30_000 })

    return { entityId, created: true }
  }).pipe(Effect.tapError(() => repository.release([source.sourceKey], owner)))
})

export const resolveSpotifyTrack = async (
  db: DatabaseClient,
  track: SpotifyImportTrack,
): Promise<ResolvedSpotifyTrack> => {
  const result = await Effect.runPromise(
    resolveCanonicalImport({
      db,
      entityType: 'track',
      url: track.trackUrl,
      externalId: track.spotifyTrackId,
      record: (entityId) => ({
        entityType: 'track',
        entityId,
        title: track.title,
        artistNames: track.artistNames,
        artists: [],
        imageUrl: track.albumImageUrl ?? undefined,
        trackNumber: track.trackNumber ?? undefined,
      }),
      linkMetadata: {
        spotifyTrackId: track.spotifyTrackId,
        durationMs: track.durationMs,
        previewUrl: track.previewUrl,
        albumName: track.albumName,
        albumSpotifyId: track.albumSpotifyId,
        discoveredBy: 'spotify',
        confidence: 'exact_source',
      },
      slug: () =>
        uniqueSlug(db, musicTracksTable, toSlug(`${track.artistNames.join(' ')} ${track.title}`)),
    }),
  )

  return { trackId: result.entityId, created: result.created }
}

export const resolveSpotifyPlaylist = async (
  db: DatabaseClient,
  playlist: SpotifyImportPlaylist,
  coverImageUrl: string | null,
  curatorId: string | null | undefined,
): Promise<SelectMusicPlaylist> => {
  const result = await Effect.runPromise(
    resolveCanonicalImport({
      db,
      entityType: 'playlist',
      url: playlist.playlistUrl,
      externalId: playlist.spotifyPlaylistId,
      record: (entityId) => ({
        entityType: 'playlist',
        entityId,
        title: playlist.title,
        artistNames: [],
        artists: [],
        description: playlist.description ?? undefined,
        imageUrl: coverImageUrl ?? playlist.coverImageUrl ?? undefined,
        curatorId: curatorId ?? null,
      }),
      linkMetadata: {
        spotifyPlaylistId: playlist.spotifyPlaylistId,
        discoveredBy: 'spotify',
        confidence: 'exact_source',
      },
      slug: () => uniqueSlug(db, musicPlaylistsTable, toSlug(playlist.title)),
    }),
  )

  const rows = await db
    .select()
    .from(musicPlaylistsTable)
    .where(eq(musicPlaylistsTable.id, result.entityId))
    .limit(1)

  const resolved = rows[0]

  if (!resolved) throw new Error('Spotify playlist link references no playlist')

  return resolved
}

const serialiseByKey = () => {
  const tails = new Map<string, Promise<void>>()

  return <A>(key: string, operation: () => Promise<A>): Promise<A> => {
    const previous = tails.get(key) ?? Promise.resolve()
    const result = previous.then(operation, operation)

    const tail = result.then(
      () => undefined,
      () => undefined,
    )

    tails.set(key, tail)

    return result.finally(() => {
      if (tails.get(key) === tail) tails.delete(key)
    })
  }
}

export const SpotifyImportResolverLocalLayer = Layer.effect(
  SpotifyImportResolver,
  Effect.gen(function* () {
    const db = yield* Database
    const serialise = serialiseByKey()

    const resolve = <A>(
      entityType: SpotifyImportEntityType,
      url: string,
      operation: () => Promise<A>,
    ) =>
      Effect.tryPromise({
        try: () => serialise(canonicalSpotifyImportResolverName(entityType, url), operation),
        catch: (error) =>
          new DatabaseError({
            message: `Failed to resolve Spotify ${entityType}: ${getErrorMessage(error)}`,
            operation: 'insert',
            table: 'music_entity_links',
          }),
      })

    return {
      resolveTrack: (track) =>
        resolve('track', track.trackUrl, () => resolveSpotifyTrack(db, track)),
      resolvePlaylist: (playlist, coverImageUrl, curatorId) =>
        resolve('playlist', playlist.playlistUrl, () =>
          resolveSpotifyPlaylist(db, playlist, coverImageUrl, curatorId),
        ),
    } satisfies SpotifyImportResolverContract
  }),
)
