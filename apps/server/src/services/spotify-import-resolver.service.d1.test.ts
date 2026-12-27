import { and, eq, inArray } from 'drizzle-orm'
import { Cause, Effect, Exit, Layer } from 'effect'
import { beforeAll, describe, expect, test } from 'vitest'

import { Database } from '@/db/layer'
import {
  musicEntityLinksTable,
  musicEntityTypesTable,
  musicPlaylistsTable,
  musicPlatformsTable,
  musicSourceIdentitiesTable,
  musicTracksTable,
} from '@/db/music-entity.schema'
import type { SpotifyImportPlaylist, SpotifyImportTrack } from '@/services/spotify.service'
import { db } from '@/test/d1'
import { withTestLayer } from '@/test/effect'

import {
  SpotifyImportResolver,
  SpotifyImportResolverLocalLayer,
  resolveSpotifyTrack,
} from './spotify-import-resolver.service'

const CONCURRENCY = 20

const TestSpotifyImportResolverLayer = SpotifyImportResolverLocalLayer.pipe(
  Layer.provide(Layer.succeed(Database)(db)),
)

const getTestResolver = () =>
  Effect.runPromise(
    withTestLayer(
      Effect.gen(function* () {
        return yield* SpotifyImportResolver
      }),
      TestSpotifyImportResolverLayer,
    ),
  )

const spotifyTrack = {
  spotifyTrackId: 'SpotifyConcurrentTrack',
  title: 'Concurrent Spotify Track',
  artistNames: ['Concurrent Artist'],
  artistSpotifyIds: ['spotify-concurrent-artist'],
  albumName: 'Concurrent Album',
  albumSpotifyId: 'spotify-concurrent-album',
  albumImageUrl: null,
  trackUrl: 'https://open.spotify.com/track/SpotifyConcurrentTrack',
  previewUrl: null,
  durationMs: 120_000,
  trackNumber: 1,
} satisfies SpotifyImportTrack

const spotifyPlaylist = {
  spotifyPlaylistId: 'SpotifyConcurrentPlaylist',
  title: 'Concurrent Spotify Playlist',
  description: null,
  coverImageUrl: null,
  ownerName: 'Concurrent Owner',
  playlistUrl: 'https://open.spotify.com/playlist/SpotifyConcurrentPlaylist',
  tracks: [],
} satisfies SpotifyImportPlaylist

beforeAll(async () => {
  await db.insert(musicEntityTypesTable).values([
    { id: 'track', displayName: 'Track' },
    { id: 'playlist', displayName: 'Playlist' },
  ])
  await db.insert(musicPlatformsTable).values({ id: 'spotify', displayName: 'Spotify' })
})

describe('D1 concurrent Spotify import resolution', () => {
  test('rejects a mismatched provider identity before claiming or writing', async () => {
    const track = {
      ...spotifyTrack,
      spotifyTrackId: 'MismatchId',
      trackUrl: 'https://open.spotify.com/track/DifferentId',
    }

    await expect(resolveSpotifyTrack(db, track)).rejects.toThrow()

    const identities = await db
      .select()
      .from(musicSourceIdentitiesTable)
      .where(eq(musicSourceIdentitiesTable.sourceKey, 'spotify:track:DifferentId'))

    expect(identities).toHaveLength(0)
  })

  test('reuses a legacy link with an equivalent normalized Spotify URL', async () => {
    const track = {
      ...spotifyTrack,
      spotifyTrackId: 'LegacyTrack',
      trackUrl: 'https://open.spotify.com/track/LegacyTrack',
    }

    await db
      .insert(musicTracksTable)
      .values({ id: 'legacy-track', title: 'Legacy', slug: 'legacy-track' })
    await db.insert(musicEntityLinksTable).values({
      entityType: 'track',
      entityId: 'legacy-track',
      platform: 'spotify',
      url: `${track.trackUrl}?si=legacy`,
      status: 'verified',
    })

    expect(await resolveSpotifyTrack(db, track)).toEqual({
      trackId: 'legacy-track',
      created: false,
    })

    const identity = await db
      .select()
      .from(musicSourceIdentitiesTable)
      .where(eq(musicSourceIdentitiesTable.sourceKey, 'spotify:track:LegacyTrack'))

    expect(identity).toMatchObject([{ state: 'resolved', entityId: 'legacy-track' }])

    const records = await db
      .select()
      .from(musicTracksTable)
      .where(eq(musicTracksTable.id, 'legacy-track'))

    expect(records).toMatchObject([{ revision: 1 }])
  })

  test('prefers the resolved canonical source over a conflicting legacy link', async () => {
    const track = {
      ...spotifyTrack,
      spotifyTrackId: 'CanonicalOwner',
      trackUrl: 'https://open.spotify.com/track/CanonicalOwner',
    }

    const canonical = await resolveSpotifyTrack(db, track)

    await db
      .insert(musicTracksTable)
      .values({ id: 'conflicting-track', title: 'Conflict', slug: 'conflicting-track' })
    await db.insert(musicEntityLinksTable).values({
      entityType: 'track',
      entityId: 'conflicting-track',
      platform: 'spotify',
      url: track.trackUrl,
      status: 'verified',
    })

    expect(await resolveSpotifyTrack(db, track)).toEqual({
      trackId: canonical.trackId,
      created: false,
    })
  })

  test('independent resolver instances converge through the canonical source claim', async () => {
    const track = {
      ...spotifyTrack,
      spotifyTrackId: 'IndependentTrack',
      trackUrl: 'https://open.spotify.com/track/IndependentTrack',
    }

    const results = await Promise.all(
      Array.from({ length: 8 }, () => resolveSpotifyTrack(db, track)),
    )

    expect(new Set(results.map((result) => result.trackId)).size).toBe(1)
    expect(results.filter((result) => result.created)).toHaveLength(1)

    const links = await db
      .select()
      .from(musicEntityLinksTable)
      .where(eq(musicEntityLinksTable.url, track.trackUrl))

    expect(links).toHaveLength(1)
  })

  test('20 concurrent track resolutions for one Spotify URL create exactly one track', async () => {
    const resolver = await getTestResolver()

    const exits = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        Effect.runPromiseExit(resolver.resolveTrack(spotifyTrack)),
      ),
    )

    const succeeded = exits.filter(Exit.isSuccess)
    const failed = exits.filter(Exit.isFailure)

    for (const exit of failed) {
      expect(Cause.hasDies(exit.cause)).toBe(false)
    }

    expect(failed).toHaveLength(0)
    expect(succeeded).toHaveLength(CONCURRENCY)
    expect(succeeded.filter((exit) => exit.value.created)).toHaveLength(1)

    const trackIds = [...new Set(succeeded.map((exit) => exit.value.trackId))]
    expect(trackIds).toHaveLength(1)

    const links = await db
      .select()
      .from(musicEntityLinksTable)
      .where(
        and(
          eq(musicEntityLinksTable.entityType, 'track'),
          eq(musicEntityLinksTable.platform, 'spotify'),
          eq(musicEntityLinksTable.url, spotifyTrack.trackUrl),
        ),
      )

    const tracks = await db
      .select()
      .from(musicTracksTable)
      .where(inArray(musicTracksTable.id, trackIds))

    expect(links).toHaveLength(1)
    expect(tracks).toHaveLength(1)
  })

  test('20 concurrent playlist resolutions for one Spotify URL create exactly one playlist', async () => {
    const resolver = await getTestResolver()

    const exits = await Promise.all(
      Array.from({ length: CONCURRENCY }, () =>
        Effect.runPromiseExit(resolver.resolvePlaylist(spotifyPlaylist, null, null)),
      ),
    )

    const succeeded = exits.filter(Exit.isSuccess)
    const failed = exits.filter(Exit.isFailure)

    for (const exit of failed) {
      expect(Cause.hasDies(exit.cause)).toBe(false)
    }

    expect(failed).toHaveLength(0)
    expect(succeeded).toHaveLength(CONCURRENCY)

    const playlistIds = [...new Set(succeeded.map((exit) => exit.value.id))]
    expect(playlistIds).toHaveLength(1)

    const links = await db
      .select()
      .from(musicEntityLinksTable)
      .where(
        and(
          eq(musicEntityLinksTable.entityType, 'playlist'),
          eq(musicEntityLinksTable.platform, 'spotify'),
          eq(musicEntityLinksTable.url, spotifyPlaylist.playlistUrl),
        ),
      )

    const playlists = await db
      .select()
      .from(musicPlaylistsTable)
      .where(inArray(musicPlaylistsTable.id, playlistIds))

    expect(links).toHaveLength(1)
    expect(playlists).toHaveLength(1)
  })
})
