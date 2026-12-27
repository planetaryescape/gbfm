import type { D1Database } from '@cloudflare/workers-types'
import { LINK_STATUS } from '@gbfm/core/status'
import { sql } from 'drizzle-orm'
import { Context, Effect, Layer, Option, Result, Schema } from 'effect'

import { Database, makeDatabaseClient } from '@/db/layer'
import { omitUndefined } from '@/lib/omit-undefined'
import { McpToolError } from '@/mcp/contracts'
import { MusicImportArtwork } from '@/mcp/music-import/artwork'
import { createArtworkStageStatement } from '@/mcp/operations/staged-store'
import type {
  JsonValue,
  OperationOutcome,
  OperationReceipt,
  OperationResult,
} from '@/mcp/operations/store'
import { createMcpOperationStore } from '@/mcp/operations/store'
import { MusicIdentityAliasCollision } from '@/services/canonical-music-identity/errors'
import { canonicalSourceWriteGuard } from '@/services/canonical-music-identity/guarded-write-statements'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import {
  asResolvedReference,
  CanonicalMusicIdentityRepository,
  type EntityReference,
} from '@/services/canonical-music-identity/repository'
import {
  aliasStatement,
  completionStatement,
  linkStatement,
  sourceClaimStatements,
  type WriteFence,
} from '@/services/canonical-music-identity/repository-statements'
import {
  parseDiscoveredSources,
  uniqueLinks,
} from '@/services/canonical-music-identity/source-result'
import { MusicLinkScraperService } from '@/services/music-link-scraper.service'

import type {
  PlaylistTrackEnrichment,
  PlaylistTrackEnrichmentInput,
} from './enrichment-orchestrator'

const count = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }))

const sourceKeySchema = Schema.String.check(Schema.isPattern(/^spotify:track:[A-Za-z0-9]{1,256}$/))

const trackRowSchema = Schema.Struct({
  title: Schema.String,
  artistNames: Schema.NullOr(Schema.String),
  coverImageUrl: Schema.NullOr(Schema.String),
  revision: count,
})

const linkRowSchema = Schema.Struct({
  platform: Schema.String.check(Schema.isMaxLength(32)),
  url: Schema.String.check(Schema.isMaxLength(2048)),
  status: Schema.Literals(['verified', 'rejected']),
  metadata: Schema.NullOr(Schema.String),
})

const linkRowsSchema = Schema.Array(linkRowSchema).check(Schema.isMaxLength(33))

const linkMetadataSchema = Schema.fromJsonString(
  Schema.Struct({ confidence: Schema.optionalKey(Schema.String) }),
)

const artistNamesSchema = Schema.fromJsonString(Schema.Array(Schema.String))

const artworkReceiptSchema = Schema.Struct({
  artwork: Schema.optionalKey(Schema.Literal('pending')),
  artworkCandidateUrl: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2048))),
})

const referenceKey = (reference: EntityReference) => `${reference.entityType}:${reference.entityId}`

const linkSignature = (
  links: ReadonlyArray<{
    readonly platform: string
    readonly url: string
    readonly status?: string
  }>,
) =>
  links
    .map((link) => `${link.platform}\0${link.url}\0${link.status ?? LINK_STATUS.VERIFIED}`)
    .sort()
    .join('\n')

const storageFailure = () => ({ status: 'unavailable' }) as const

/** Thin guarded adapter over the authoritative canonical enrichment policy.
 * Uses the shared MusicLinkScraperService discovery, uniqueLinks/
 * parseDiscoveredSources, canonical claim/completion SQL and staged
 * MusicImportArtwork recovery inside one operation receipt/fence.
 */
export const makeGuardedPlaylistTrackEnrichment = (dependencies: {
  readonly database: D1Database
  readonly now: () => number
}): PlaylistTrackEnrichment => {
  const db = makeDatabaseClient(dependencies.database)
  const repository = new CanonicalMusicIdentityRepository(db)
  const store = createMcpOperationStore(dependencies.database)

  return Effect.fn('PlaylistTrackEnrichmentAdapter.execute')(function* (
    input: PlaylistTrackEnrichmentInput,
  ): Effect.fn.Return<OperationResult> {
    if (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
      return { status: 'invalid_input' } as const

    const key = Schema.decodeUnknownOption(sourceKeySchema)(input.sourceKey)

    if (Option.isNone(key)) return { status: 'invalid_input' } as const

    const source = yield* parseMusicSource(
      `https://open.spotify.com/track/${key.value.slice('spotify:track:'.length)}`,
      'track',
    ).pipe(Effect.result)

    if (Result.isFailure(source) || source.success.sourceKey !== key.value)
      return { status: 'invalid_input' } as const

    const reference: EntityReference = { entityType: 'track', entityId: input.trackId }

    const normalizedInput: JsonValue = {
      trackId: input.trackId,
      expectedRevision: input.expectedRevision,
      sourceKey: input.sourceKey,
      mode: 'enrich',
      artworkDelivery: input.artworkDelivery,
      coupled: input.coupled.normalizedInput,
    }

    const checkpoint = () =>
      input.checkpoint(['catalogue:write', 'catalogue:import', 'providers:read', 'playlists:write'])

    const services = yield* Effect.context()
    const runPromise = Effect.runPromiseWith(services)

    const authorize = async (outcome?: OperationOutcome) => {
      const current = await runPromise(checkpoint().pipe(Effect.result))

      if (Result.isFailure(current)) {
        if (current.failure.code === 'access_denied') return false

        throw new Error('Playlist track enrichment authority unavailable')
      }

      if (
        current.success.actorId !== input.key.actorId ||
        current.success.clientId !== input.key.clientId ||
        current.success.resource !== input.key.resource
      )
        return false

      const target = await db.get(sql`SELECT 1 FROM music_tracks t
        WHERE t.id=${input.trackId} AND (${current.success.liveGuard})
          AND EXISTS (SELECT 1 FROM music_source_identities s
            WHERE s.source_key=${source.success.sourceKey} AND s.state='resolved'
              AND s.entity_type='track' AND s.entity_id=t.id)`)

      if (!target) return false

      return input.coupled.authorize(current.success, outcome)
    }

    const recoverArtwork = Effect.fn('PlaylistTrackEnrichmentAdapter.recoverArtwork')(function* (
      result: OperationReceipt & { readonly status: 'applied' | 'replayed' },
      candidateUrl?: string,
    ): Effect.fn.Return<OperationResult> {
      if (input.artworkDelivery !== 'best_effort') return result

      const receipt = Schema.decodeUnknownOption(artworkReceiptSchema)(result.outcome.result)

      if (Option.isNone(receipt) || receipt.value.artwork !== 'pending') return result

      const candidate = candidateUrl ?? receipt.value.artworkCandidateUrl
      const artwork = yield* Effect.serviceOption(MusicImportArtwork)

      if (Option.isNone(artwork)) return { status: 'unavailable' } as const

      const request = {
        key: input.key,
        normalizedInput,
        sourceKey: source.success.sourceKey,
        checkpoint: () => checkpoint(),
      }

      const artworkRequest =
        candidate === undefined
          ? request
          : {
              ...request,
              resolveSourceArtwork: () => Effect.succeed<string | null>(candidate),
            }

      const recovered = yield* artwork.value.run(artworkRequest, true).pipe(Effect.result)

      if (Result.isFailure(recovered)) {
        if (recovered.failure.code === 'access_denied') return { status: 'access_denied' } as const

        return result
      }

      return result
    })

    const lookup = Effect.fn('PlaylistTrackEnrichmentAdapter.lookup')(function* () {
      return yield* Effect.tryPromise({
        try: () =>
          store.lookup({
            key: input.key,
            normalizedInput,
            now: dependencies.now(),
            authorize,
          }),
        catch: () => storageFailure(),
      }).pipe(Effect.catch(() => Effect.succeed(storageFailure())))
    })

    const prior = yield* lookup()

    if (prior.status !== 'miss') {
      if (prior.status === 'replayed') return yield* recoverArtwork(prior)

      return prior
    }

    const current = yield* checkpoint().pipe(Effect.result)

    if (Result.isFailure(current))
      return {
        status: current.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
      } as const

    if (
      current.success.actorId !== input.key.actorId ||
      current.success.clientId !== input.key.clientId ||
      current.success.resource !== input.key.resource
    )
      return { status: 'access_denied' } as const

    const authorization = yield* Effect.tryPromise({
      try: () => input.coupled.authorize(current.success),
      catch: () =>
        new McpToolError({
          code: 'unavailable',
          message: 'Playlist track enrichment authorization unavailable.',
        }),
    }).pipe(Effect.result)

    if (Result.isFailure(authorization)) return { status: 'unavailable' } as const

    if (!authorization.success) return { status: 'access_denied' } as const

    const trackRead = yield* Effect.tryPromise({
      try: () =>
        db.get(sql`SELECT title,artistNames,coverImageUrl,revision FROM music_tracks
          WHERE id=${input.trackId} AND revision=${input.expectedRevision}
            AND (${current.success.liveGuard})
            AND EXISTS (SELECT 1 FROM music_source_identities s
              WHERE s.source_key=${source.success.sourceKey} AND s.state='resolved'
                AND s.entity_type='track' AND s.entity_id=music_tracks.id)`),
      catch: () => storageFailure(),
    }).pipe(Effect.result)

    if (Result.isFailure(trackRead)) return { status: 'unavailable' } as const

    if (trackRead.success === undefined) {
      const raced = yield* lookup()

      return raced.status === 'miss' ? ({ status: 'conflict' } as const) : raced
    }

    const decodedTrack = Schema.decodeUnknownOption(trackRowSchema)(trackRead.success)

    if (Option.isNone(decodedTrack)) return { status: 'unavailable' } as const

    const track = decodedTrack.value
    let artistName: string | undefined

    if (track.artistNames !== null) {
      const parsedArtistNames = Schema.decodeUnknownOption(artistNamesSchema)(track.artistNames)

      if (Option.isNone(parsedArtistNames)) return { status: 'unavailable' } as const

      artistName = parsedArtistNames.value.join(', ')
    }

    const linksRaw = yield* Effect.tryPromise({
      try: () =>
        db.all(sql`SELECT platform,url,status,metadata FROM music_entity_links
          WHERE entity_type='track' AND entityId=${input.trackId}
          ORDER BY platform LIMIT 33`),
      catch: () => undefined,
    }).pipe(Effect.catch(() => Effect.succeed(undefined)))

    if (linksRaw === undefined) return { status: 'unavailable' } as const

    const existing = yield* Schema.decodeUnknownEffect(linkRowsSchema)(linksRaw).pipe(Effect.result)

    if (Result.isFailure(existing)) return { status: 'unavailable' } as const

    let exactUrl: string | undefined
    let skip = false

    for (const link of existing.success) {
      const detail =
        link.metadata === null
          ? Option.none<{ readonly confidence?: string | undefined }>()
          : Schema.decodeUnknownOption(linkMetadataSchema)(link.metadata)

      if (link.metadata !== null && Option.isNone(detail)) return { status: 'unavailable' }

      const confidence = Option.isSome(detail) ? detail.value.confidence : undefined

      if (link.status === 'verified' && confidence !== 'exact_source') skip = true

      if (
        link.platform === 'spotify' &&
        link.status === 'verified' &&
        confidence === 'exact_source'
      ) {
        const parsed = yield* parseMusicSource(link.url, 'track').pipe(Effect.result)

        if (Result.isSuccess(parsed) && parsed.success.sourceKey === source.success.sourceKey)
          exactUrl = link.url
      }
    }

    if (exactUrl === undefined) return { status: 'not_found' } as const

    const now = dependencies.now()
    const date = new Date(now)

    if (skip) {
      const result = yield* Effect.tryPromise({
        try: () =>
          store.execute({
            key: input.key,
            normalizedInput,
            now,
            authorize,
            build: (ctx) => {
              const live = sql`(${ctx.fence}) AND (${current.success.liveGuard})`

              const unchanged = sql`(${live})
                AND EXISTS (SELECT 1 FROM music_tracks
                  WHERE id=${input.trackId} AND revision=${input.expectedRevision}
                    AND title IS ${track.title}
                    AND artistNames IS ${track.artistNames}
                    AND coverImageUrl IS ${track.coverImageUrl})
                AND EXISTS (SELECT 1 FROM music_entity_links
                  WHERE entity_type='track' AND entityId=${input.trackId}
                    AND platform='spotify' AND status='verified' AND url=${exactUrl}
                    AND json_valid(metadata)
                    AND json_extract(metadata,'$.confidence')='exact_source')`

              const coupled = input.coupled.build({ ctx, fence: unchanged })

              return {
                statements: [...coupled.statements],
                assertApplied: sql`(${unchanged}) AND (${coupled.assertApplied})`,
                outcome: {
                  result: {
                    trackId: input.trackId,
                    changed: false,
                    insertedCount: 0,
                    skipped: true,
                    coupled: coupled.result,
                  },
                  revision: input.expectedRevision,
                  access: reference,
                },
              }
            },
          }),
        catch: () => storageFailure(),
      }).pipe(Effect.catch(() => Effect.succeed(storageFailure())))

      return result
    }

    const scraperOption = yield* Effect.serviceOption(MusicLinkScraperService)

    if (Option.isNone(scraperOption)) return { status: 'unavailable' } as const

    const scraper = scraperOption.value

    const discovered = yield* scraper
      .discoverCrossPlatformLinks(
        omitUndefined({
          entityType: 'track' as const,
          url: source.success.canonicalUrl,
          trackTitle: track.title,
          artistName,
        }),
      )
      .pipe(Effect.result)

    if (Result.isFailure(discovered)) {
      if (discovered.failure.statusCode === 404) return { status: 'not_found' } as const

      if (discovered.failure.statusCode === 400) return { status: 'invalid_input' } as const

      return { status: 'unavailable' } as const
    }

    const refreshedLinks = uniqueLinks(source.success, discovered.success, date)

    const sources = yield* parseDiscoveredSources(source.success, refreshedLinks, 'track').pipe(
      Effect.result,
    )

    if (Result.isFailure(sources)) return { status: 'invalid_input' } as const

    const thumbnail = discovered.success.entityMeta?.thumbnailUrl
    let artworkCandidateUrl: string | undefined

    if (
      input.artworkDelivery === 'best_effort' &&
      thumbnail !== undefined &&
      thumbnail.length > 0
    ) {
      const decodedThumbnail = Schema.decodeUnknownOption(
        Schema.String.check(Schema.isMaxLength(2048)),
      )(thumbnail)

      if (Option.isNone(decodedThumbnail)) return { status: 'unavailable' } as const

      artworkCandidateUrl = decodedThumbnail.value
    }

    const ownerToken = crypto.randomUUID()
    const ownedSources: Array<typeof source.success> = []
    const ownershipNow = new Date(now)
    const leaseExpiresAt = new Date(now + 30_000)

    for (const candidate of sources.success) {
      if (candidate.sourceKey === source.success.sourceKey) continue

      const known = yield* repository.lookup(candidate).pipe(Effect.result)

      if (Result.isFailure(known))
        return {
          status: known.failure instanceof MusicIdentityAliasCollision ? 'conflict' : 'unavailable',
        } as const

      if (known.success === undefined) {
        ownedSources.push(candidate)
        continue
      }

      const owner = asResolvedReference(known.success)

      if (owner !== undefined) {
        if (referenceKey(owner) !== referenceKey(reference)) return { status: 'conflict' } as const

        continue
      }

      if (known.success.state !== 'resolving') return { status: 'unavailable' } as const

      const existingLease = known.success.leaseExpiresAt?.getTime()

      if (existingLease === undefined || existingLease >= ownershipNow.getTime())
        return { status: 'unavailable' } as const

      ownedSources.push(candidate)
    }

    const linksChanged = linkSignature(existing.success) !== linkSignature(refreshedLinks)
    const changed = linksChanged || ownedSources.length > 0
    const revision = input.expectedRevision + (changed ? 1 : 0)

    const result = yield* Effect.tryPromise({
      try: () =>
        store.execute({
          key: input.key,
          normalizedInput,
          now,
          authorize,
          build: (ctx) => {
            const live = sql`(${ctx.fence}) AND (${current.success.liveGuard})`

            const sourceFence = {
              reference,
              ownerToken,
              ownedSources,
              aliases: sources.success,
              additionalGuard: live,
            } satisfies WriteFence

            const sourceGuard = canonicalSourceWriteGuard(sourceFence)

            const claimStatements = ownedSources.flatMap((candidate) =>
              sourceClaimStatements({
                source: candidate,
                ownerToken,
                leaseExpiresAt,
                now: ownershipNow,
                guard: live,
                prepare: ctx.prepare,
              }),
            )

            const sourceLinkGuard = sql`EXISTS (SELECT 1 FROM music_entity_links
              WHERE entity_type='track' AND entityId=${input.trackId}
                AND platform='spotify' AND status='verified' AND url=${exactUrl}
                AND json_valid(metadata)
                AND json_extract(metadata,'$.confidence')='exact_source')`

            const metadataGuard = sql`EXISTS (SELECT 1 FROM music_tracks
              WHERE id=${input.trackId}
                AND title IS ${track.title}
                AND artistNames IS ${track.artistNames}
                AND coverImageUrl IS ${track.coverImageUrl})`

            const rootGuard = sql`(${live}) AND (${sourceGuard})
              AND (${sourceLinkGuard}) AND (${metadataGuard})`

            const rootWinner = sql`EXISTS (SELECT 1 FROM music_tracks
              WHERE id=${input.trackId} AND revision=${revision}
                AND last_operation_id=${ctx.attemptId})`

            const dependentFence: WriteFence = {
              ...sourceFence,
              additionalGuard: sql`(${live}) AND (${sourceGuard})
                AND (${sourceLinkGuard}) AND (${rootWinner})`,
            }

            const statements = [
              ...claimStatements,
              ctx.prepare(sql`UPDATE music_tracks
                SET revision=revision+${changed ? 1 : 0},
                  last_operation_id=${ctx.attemptId}
                  ${changed ? sql`,updatedAt=${now}` : sql``}
                WHERE id=${input.trackId} AND revision=${input.expectedRevision}
                  AND (${rootGuard})
                  ${changed ? sql`AND revision < ${Number.MAX_SAFE_INTEGER}` : sql``}`),
              ctx.assert(sql`(${rootGuard}) AND (${rootWinner})`),
            ]

            if (artworkCandidateUrl !== undefined)
              statements.push(
                createArtworkStageStatement(ctx, {
                  disposition: 'reused',
                  entityType: 'track',
                  entityId: input.trackId,
                  catalogueRevision: revision,
                  sourceIdentityKey: source.success.sourceKey,
                  artworkPolicy: 'best_effort',
                }),
              )

            for (const link of refreshedLinks)
              statements.push(linkStatement(db, reference, link, dependentFence, date))

            for (const item of sources.success)
              statements.push(aliasStatement(db, item, dependentFence, date))

            for (const item of sources.success)
              statements.push(
                ctx.prepare(sql`UPDATE music_source_identities
                  SET last_scraped_at=${now}, updated_at=${now}
                  WHERE source_key=${item.sourceKey} AND state='resolved'
                    AND entity_type='track' AND entity_id=${input.trackId}
                    AND (${sourceGuard})`),
              )

            if (ownedSources.length > 0)
              statements.push(completionStatement(db, dependentFence, date, date))

            const linkAssertions = refreshedLinks.map(
              (link) => sql`EXISTS (SELECT 1 FROM music_entity_links
                WHERE entity_type='track' AND entityId=${input.trackId}
                  AND platform=${link.platform} AND url=${link.url} AND status='verified')`,
            )

            const aliasAssertions = sources.success.map(
              (item) => sql`EXISTS (SELECT 1 FROM music_source_aliases
                WHERE normalized_url=${item.normalizedUrl} AND source_key=${item.sourceKey})`,
            )

            const sourceAssertions = sources.success.map(
              (item) => sql`EXISTS (SELECT 1 FROM music_source_identities
                WHERE source_key=${item.sourceKey} AND state='resolved'
                  AND entity_type='track' AND entity_id=${input.trackId})`,
            )

            const artworkStageGuard =
              artworkCandidateUrl === undefined
                ? sql`1`
                : sql`EXISTS (SELECT 1 FROM mcp_operation_artwork
                    WHERE operation_id=${ctx.operationId} AND entity_type='track'
                      AND entity_id=${input.trackId} AND catalogue_revision=${revision}
                      AND source_identity_key=${source.success.sourceKey}
                      AND artwork_policy='best_effort' AND phase='pending')`

            const postconditions = sql.join(
              [
                sql`(${live})`,
                sql`(${rootWinner})`,
                sql`(${sourceLinkGuard})`,
                artworkStageGuard,
                ...linkAssertions,
                ...aliasAssertions,
                ...sourceAssertions,
              ],
              sql` AND `,
            )

            const coupled = input.coupled.build({ ctx, fence: postconditions })
            statements.push(...coupled.statements)

            const baseResult = {
              trackId: input.trackId,
              changed,
              insertedCount: refreshedLinks.filter(
                (link) => link.platform !== source.success.platform,
              ).length,
              skipped: false,
              coupled: coupled.result,
            }

            const outcomeResult =
              artworkCandidateUrl === undefined
                ? baseResult
                : {
                    ...baseResult,
                    artwork: 'pending' as const,
                    artworkCandidateUrl,
                  }

            return {
              statements,
              assertApplied: sql`(${postconditions}) AND (${coupled.assertApplied})`,
              outcome: {
                result: outcomeResult,
                revision,
                access: reference,
              },
            }
          },
        }),
      catch: () => storageFailure(),
    }).pipe(Effect.catch(() => Effect.succeed(storageFailure())))

    if (result.status === 'applied' || result.status === 'replayed')
      return yield* recoverArtwork(result, artworkCandidateUrl)

    return result
  })
}

export class PlaylistTrackEnrichmentService extends Context.Service<
  PlaylistTrackEnrichmentService,
  PlaylistTrackEnrichment
>()('gbfm/playlist/TrackEnrichment') {}

export const PlaylistTrackEnrichmentLive = Layer.effect(
  PlaylistTrackEnrichmentService,
  Effect.gen(function* () {
    const db = yield* Database

    return makeGuardedPlaylistTrackEnrichment({ database: db.$client, now: Date.now })
  }),
)
