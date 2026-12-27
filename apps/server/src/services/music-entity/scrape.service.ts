import { LINK_STATUS } from '@gbfm/core/status'
import { Effect } from 'effect'

import type {
  MusicEntityType,
  SelectMusicAlbum,
  SelectMusicArtist,
  SelectMusicEntityLink,
  SelectMusicPlaylist,
  SelectMusicTrack,
} from '@/db/music-entity.schema'
import { DatabaseError, ValidationError } from '@/errors'
import { omitUndefined } from '@/lib/omit-undefined'
import type {
  MusicLinkScraperService,
  MusicScraperError,
} from '@/services/music-link-scraper.service'
import { parseArtistNames } from '@/services/parse-artist-names'
import { toSlug } from '@/services/to-slug'

import { createAlbumEffect, getAlbumByIdEffect } from './album.service'
import {
  findOrCreateArtist,
  findOrCreateArtistsByName,
  getArtistByIdEffect,
} from './artist.service'
import { addLinkEffect } from './link.service'
import { createPlaylistEffect, getPlaylistByIdEffect } from './playlist.service'
import { createTrackEffect, getTrackByIdEffect } from './track.service'

type ScrapeableMusicEntityType = Exclude<MusicEntityType, 'label'>

const unreachableEntityType = (entityType: never): never => {
  throw new Error(`Unexpected scrapeable music entity type: ${String(entityType)}`)
}

export type MusicMetadataScrapeInput = {
  readonly artistName?: string
  readonly albumTitle?: string
  readonly trackTitle?: string
  readonly mbid?: string
  readonly isrc?: string
}

type ScrapedMusicEntityByType = {
  readonly artist: SelectMusicArtist
  readonly album: SelectMusicAlbum
  readonly track: SelectMusicTrack
  readonly playlist: SelectMusicPlaylist
}

export type ScrapedMusicEntity = {
  readonly [Type in keyof ScrapedMusicEntityByType]: {
    readonly entityType: Type
    readonly entity: ScrapedMusicEntityByType[Type]
    readonly links: ReadonlyArray<SelectMusicEntityLink>
  }
}[keyof ScrapedMusicEntityByType]

const scrapedEntity = <Type extends keyof ScrapedMusicEntityByType>(
  entityType: Type,
  entity: ScrapedMusicEntityByType[Type],
) => ({ entityType, entity })

const reloadScrapedEntity = (
  resolved: {
    readonly entityType: ScrapeableMusicEntityType
    readonly entity: { readonly id: string }
  },
  links: ReadonlyArray<SelectMusicEntityLink>,
) =>
  Effect.gen(function* () {
    switch (resolved.entityType) {
      case 'artist': {
        const entity = yield* getArtistByIdEffect(resolved.entity.id)

        return { ...scrapedEntity('artist', entity), links } satisfies ScrapedMusicEntity
      }

      case 'album': {
        const entity = yield* getAlbumByIdEffect(resolved.entity.id)

        return { ...scrapedEntity('album', entity), links } satisfies ScrapedMusicEntity
      }

      case 'track': {
        const entity = yield* getTrackByIdEffect(resolved.entity.id)

        return { ...scrapedEntity('track', entity), links } satisfies ScrapedMusicEntity
      }

      case 'playlist': {
        const entity = yield* getPlaylistByIdEffect(resolved.entity.id)

        return { ...scrapedEntity('playlist', entity), links } satisfies ScrapedMusicEntity
      }

      default:
        return unreachableEntityType(resolved.entityType)
    }
  }).pipe(
    Effect.catchTag(
      'NotFoundError',
      () =>
        new DatabaseError({
          message: 'Scraped music entity disappeared during link persistence.',
          operation: 'select',
          table: 'music_entity_links',
        }),
    ),
  )

export const scrapeAndCreateEntityWithoutSourceEffect = (
  scraper: MusicLinkScraperService,
  entityType: ScrapeableMusicEntityType,
  input: MusicMetadataScrapeInput,
) =>
  Effect.gen(function* () {
    const result = yield* scraper.scrape(omitUndefined({ ...input, entityType }))
    const meta = result.entityMeta

    if (!hasUsableScrapeResult(result)) {
      return yield* new ValidationError({
        message: 'Music metadata resolution returned no metadata or links',
        field: 'url',
      })
    }

    const rawArtistName = meta?.artistName ?? input.artistName

    const foundArtists =
      rawArtistName && (entityType === 'album' || entityType === 'track')
        ? yield* findOrCreateArtistsByName(parseArtistNames(rawArtistName))
        : undefined

    const artistNames = foundArtists?.map((artist) => artist.name)
    const artistIds = foundArtists?.map((artist) => artist.id)

    const resolved = yield* (() => {
      switch (entityType) {
        case 'artist': {
          const name = meta?.artistName ?? input.artistName ?? 'Unknown Artist'

          return findOrCreateArtist(name, omitUndefined({ imageUrl: meta?.thumbnailUrl })).pipe(
            Effect.map((entity) => scrapedEntity('artist', entity)),
          )
        }

        case 'album': {
          const title = meta?.title ?? input.albumTitle ?? 'Untitled Album'

          return createAlbumEffect(
            omitUndefined({
              title,
              slug: toSlug(title),
              artistNames,
              artistIds,
              coverImageUrl: meta?.thumbnailUrl,
            }),
          ).pipe(Effect.map((entity) => scrapedEntity('album', entity)))
        }

        case 'track': {
          const title = meta?.title ?? input.trackTitle ?? 'Untitled Track'

          return createTrackEffect(
            omitUndefined({
              title,
              slug: toSlug(title),
              artistNames,
              artistIds,
              coverImageUrl: meta?.thumbnailUrl,
            }),
          ).pipe(Effect.map((entity) => scrapedEntity('track', entity)))
        }

        case 'playlist': {
          const title = meta?.title ?? 'Untitled Playlist'

          return createPlaylistEffect(
            omitUndefined({
              title,
              slug: toSlug(title),
              coverImageUrl: meta?.thumbnailUrl,
            }),
          ).pipe(Effect.map((entity) => scrapedEntity('playlist', entity)))
        }

        default:
          return unreachableEntityType(entityType)
      }
    })()

    const inserted: Array<SelectMusicEntityLink> = []

    for (const link of result.links) {
      const row = yield* Effect.catch(
        addLinkEffect({
          entityType: resolved.entityType,
          entityId: resolved.entity.id,
          platform: link.platform,
          url: link.url,
          status: LINK_STATUS.VERIFIED,
          verifiedAt: link.scrapedAt,
          scrapedAt: link.scrapedAt,
          metadata: link.metadata,
        }),
        (error) =>
          Effect.andThen(
            Effect.logWarning(`Failed to persist scraped link ${link.platform}: ${error.message}`),
            Effect.succeed<SelectMusicEntityLink | null>(null),
          ),
      )

      if (row) inserted.push(row)
    }

    const reloaded = yield* reloadScrapedEntity(resolved, inserted)

    yield* Effect.logInfo(
      `[MusicEntity] Scraped ${inserted.length} links for ${reloaded.entityType}:${reloaded.entity.id}`,
    )

    return reloaded
  }).pipe(
    Effect.withSpan('musicEntity.scrapeAndCreateEntityWithoutSource', {
      attributes: { entityType },
    }),
  )

const hasUsableScrapeResult = (result: {
  readonly links: ReadonlyArray<unknown>
  readonly entityMeta?:
    | {
        readonly title?: string | undefined
        readonly artistName?: string | undefined
        readonly thumbnailUrl?: string | undefined
        readonly isrc?: string | undefined
      }
    | undefined
}): boolean =>
  result.links.length > 0 ||
  Boolean(
    result.entityMeta?.title ||
    result.entityMeta?.artistName ||
    result.entityMeta?.thumbnailUrl ||
    result.entityMeta?.isrc,
  )

export type ScrapeWithoutSourceError = MusicScraperError | ValidationError
