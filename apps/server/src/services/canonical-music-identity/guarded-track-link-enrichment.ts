import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import { Effect, Option, Result, Schema } from 'effect'

import { makeDatabaseClient } from '@/db/layer'
import type { CommandAuthority } from '@/mcp/command-authority'
import { createArtworkStageStatement } from '@/mcp/operations/staged-store'
import {
  createMcpOperationStore,
  type OperationKey,
  type OperationOutcome,
  type OperationResult,
} from '@/mcp/operations/store'
import type { ScrapedLink } from '@/services/music-link-scraper.service'

import type { GuardedSpotifyCoupledItem } from './guarded-spotify-refresh'
import { canonicalSourceWriteGuard } from './guarded-write-statements'
import { parseMusicSource, type ParsedMusicSource } from './music-source'
import type { DiscoveredMusicLink, MusicLinkDiscoveryError } from './odesli-discovery'
import { CanonicalMusicIdentityRepository, ClaimResult } from './repository'
import {
  aliasStatement,
  completionStatement,
  linkStatement,
  type WriteFence,
} from './repository-statements'

const sourceKey = Schema.String.check(Schema.isPattern(/^spotify:track:[A-Za-z0-9]{1,256}$/))

const linkRow = Schema.Struct({
  platform: Schema.String.check(Schema.isMaxLength(32)),
  url: Schema.String.check(Schema.isMaxLength(2048)),
  status: Schema.Literals(['verified', 'rejected']),
  metadata: Schema.NullOr(Schema.String),
})

const linkRows = Schema.Array(linkRow).check(Schema.isMaxLength(32))

const metadata = Schema.fromJsonString(
  Schema.Struct({ confidence: Schema.optionalKey(Schema.String) }),
)

const targetRow = Schema.Struct({ revision: Schema.Int })

export type GuardedTrackLinkEnrichmentInput = {
  readonly key: OperationKey
  readonly checkpoint: ReturnType<typeof CommandAuthority.of>['checkpoint']
  readonly trackId: string
  readonly expectedRevision: number
  readonly sourceKey: string
  readonly artworkDelivery: 'preserve' | 'best_effort'
  readonly coupled: GuardedSpotifyCoupledItem
}

export const spotifyTrackEnrichmentNormalizedInput = (input: GuardedTrackLinkEnrichmentInput) => ({
  trackId: input.trackId,
  expectedRevision: input.expectedRevision,
  sourceKey: input.sourceKey,
  artworkDelivery: input.artworkDelivery,
  coupled: input.coupled.normalizedInput,
})

export const makeGuardedTrackLinkEnrichment = (dependencies: {
  readonly database: D1Database
  readonly discover: (input: {
    readonly sourceKey: string
  }) => Effect.Effect<ReadonlyArray<DiscoveredMusicLink>, MusicLinkDiscoveryError>
  readonly now: () => number
}) => {
  const db = makeDatabaseClient(dependencies.database)
  const store = createMcpOperationStore(dependencies.database)
  const repository = new CanonicalMusicIdentityRepository(db)

  return Effect.fn('GuardedTrackLinkEnrichment.execute')(function* (
    input: GuardedTrackLinkEnrichmentInput,
  ): Effect.fn.Return<OperationResult> {
    const parsedKey = Schema.decodeUnknownOption(sourceKey)(input.sourceKey)

    if (
      Option.isNone(parsedKey) ||
      !Number.isSafeInteger(input.expectedRevision) ||
      input.expectedRevision < 0
    )
      return { status: 'invalid_input' } as const

    const source = yield* parseMusicSource(
      `https://open.spotify.com/track/${parsedKey.value.slice('spotify:track:'.length)}`,
      'track',
    ).pipe(Effect.result)

    if (Result.isFailure(source) || source.success.sourceKey !== parsedKey.value)
      return { status: 'invalid_input' } as const

    const services = yield* Effect.context()
    const normalizedInput = spotifyTrackEnrichmentNormalizedInput(input)

    const checkpoint = () =>
      input.checkpoint(['catalogue:write', 'catalogue:import', 'providers:read', 'playlists:write'])

    const authorize = async (outcome?: OperationOutcome) => {
      const current = await Effect.runPromiseWith(services)(checkpoint().pipe(Effect.result))

      if (Result.isFailure(current)) {
        if (current.failure.code === 'access_denied') return false
        throw new Error('Track enrichment authority unavailable')
      }

      if (
        current.success.actorId !== input.key.actorId ||
        current.success.clientId !== input.key.clientId ||
        current.success.resource !== input.key.resource
      )
        return false

      if (!(await input.coupled.authorize(current.success, outcome))) return false

      return Boolean(
        await db.get(sql`SELECT 1 FROM music_tracks t WHERE t.id=${input.trackId}
        AND (${current.success.liveGuard}) AND EXISTS (
          SELECT 1 FROM music_source_identities s WHERE s.source_key=${source.success.sourceKey}
            AND s.state='resolved' AND s.entity_type='track' AND s.entity_id=t.id)`),
      )
    }

    const lookup = () =>
      Effect.tryPromise({
        try: () =>
          store.lookup({ key: input.key, normalizedInput, now: dependencies.now(), authorize }),
        catch: () => ({ status: 'unavailable' }) as const,
      }).pipe(Effect.catch((error) => Effect.succeed(error)))

    const prior = yield* lookup()

    if (prior.status !== 'miss') return prior

    const current = yield* checkpoint().pipe(Effect.result)

    if (Result.isFailure(current))
      return {
        status: current.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
      } as const

    const authorized = yield* Effect.tryPromise({
      try: () => input.coupled.authorize(current.success),
      catch: () => false,
    }).pipe(Effect.result)

    if (Result.isFailure(authorized)) return { status: 'unavailable' } as const

    if (
      !authorized.success ||
      current.success.actorId !== input.key.actorId ||
      current.success.clientId !== input.key.clientId ||
      current.success.resource !== input.key.resource
    )
      return { status: 'access_denied' } as const

    const read = yield* Effect.tryPromise({
      try: async () => ({
        target: await db.get(sql`SELECT revision FROM music_tracks WHERE id=${input.trackId}
          AND revision=${input.expectedRevision} AND (${current.success.liveGuard})`),
        links: await db.all(sql`SELECT platform,url,status,metadata FROM music_entity_links
          WHERE entity_type='track' AND entityId=${input.trackId} ORDER BY platform LIMIT 33`),
      }),
      catch: () => false,
    }).pipe(Effect.result)

    if (Result.isFailure(read)) return { status: 'unavailable' } as const
    const target = Schema.decodeUnknownOption(targetRow)(read.success.target)

    if (Option.isNone(target)) {
      const raced = yield* lookup()

      return raced.status === 'miss' ? ({ status: 'conflict' } as const) : raced
    }

    const existing = Schema.decodeUnknownOption(linkRows)(read.success.links)

    if (Option.isNone(existing)) return { status: 'unavailable' } as const

    let exactUrl: string | undefined
    let skip = false

    for (const link of existing.value) {
      const detail =
        link.metadata === null ? undefined : Schema.decodeUnknownOption(metadata)(link.metadata)

      if (detail && Option.isNone(detail)) return { status: 'unavailable' } as const
      const confidence = detail && Option.isSome(detail) ? detail.value.confidence : undefined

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

    if (!exactUrl) return { status: 'not_found' } as const

    const discovered = skip
      ? Result.succeed<ReadonlyArray<DiscoveredMusicLink>>([])
      : yield* dependencies.discover({ sourceKey: source.success.sourceKey }).pipe(Effect.result)

    if (Result.isFailure(discovered)) {
      if (
        discovered.failure.reason === 'invalid_input' ||
        discovered.failure.reason === 'invalid_response'
      )
        return { status: 'invalid_input' } as const

      return {
        status: discovered.failure.reason === 'not_found' ? 'not_found' : 'unavailable',
      } as const
    }

    const additions: Array<{
      readonly link: DiscoveredMusicLink
      readonly source: ParsedMusicSource
    }> = []

    const usedPlatforms = new Set(existing.value.map((link) => link.platform))

    for (const item of discovered.success) {
      if (usedPlatforms.has(item.platform)) continue
      const parsed = yield* parseMusicSource(item.url, 'track').pipe(Effect.result)

      if (
        Result.isFailure(parsed) ||
        parsed.success.sourceKey !== item.sourceKey ||
        (parsed.success.platform !== item.platform &&
          !(item.platform === 'youtube_music' && parsed.success.platform === 'youtube'))
      )
        return { status: 'invalid_input' } as const
      usedPlatforms.add(item.platform)
      additions.push({ link: item, source: parsed.success })
    }

    if (existing.value.length + additions.length > 32) return { status: 'invalid_input' } as const

    const ownerToken = crypto.randomUUID()
    const owned: Array<ParsedMusicSource> = []

    const references = new Map<string, ParsedMusicSource>([
      [source.success.sourceKey, source.success],
    ])

    const work = Effect.gen(function* () {
      for (const item of additions) {
        if (references.has(item.source.sourceKey)) continue
        const checked = yield* checkpoint().pipe(Effect.result)

        if (Result.isFailure(checked))
          return {
            status: checked.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
          } as const

        const parent = yield* Effect.tryPromise({
          try: () => input.coupled.authorize(checked.success),
          catch: () => false,
        }).pipe(Effect.result)

        if (Result.isFailure(parent)) return { status: 'unavailable' } as const

        if (
          !parent.success ||
          checked.success.actorId !== input.key.actorId ||
          checked.success.clientId !== input.key.clientId ||
          checked.success.resource !== input.key.resource
        )
          return { status: 'access_denied' } as const
        const known = yield* repository.lookup(item.source).pipe(Effect.result)

        if (Result.isFailure(known)) return { status: 'conflict' } as const

        const claim = yield* repository
          .claim(item.source, ownerToken, new Date(dependencies.now()), 30_000)
          .pipe(Effect.result)

        if (Result.isFailure(claim)) return { status: 'unavailable' } as const

        if (ClaimResult.$is('busy')(claim.success)) return { status: 'unavailable' } as const

        if (ClaimResult.$is('resolved')(claim.success)) {
          if (
            claim.success.reference.entityType !== 'track' ||
            claim.success.reference.entityId !== input.trackId
          )
            return { status: 'conflict' } as const
        } else owned.push(item.source)
        references.set(item.source.sourceKey, item.source)
      }

      const fresh = yield* checkpoint().pipe(Effect.result)

      if (Result.isFailure(fresh))
        return {
          status: fresh.failure.code === 'access_denied' ? 'access_denied' : 'unavailable',
        } as const

      if (
        fresh.success.actorId !== input.key.actorId ||
        fresh.success.clientId !== input.key.clientId ||
        fresh.success.resource !== input.key.resource
      )
        return { status: 'access_denied' } as const
      const now = dependencies.now()

      const resolvedLinks = [
        ...existing.value.map(({ platform, url, status }) => ({ platform, url, status })),
        ...additions.map(({ link }) => ({
          platform: link.platform,
          url: link.url,
          status: 'verified',
        })),
      ]

      const insertedCount = resolvedLinks.filter((link) => link.platform !== 'spotify').length

      return yield* Effect.tryPromise({
        try: () =>
          store.execute({
            key: input.key,
            normalizedInput,
            now,
            authorize,
            build: (ctx) => {
              const reference = { entityType: 'track' as const, entityId: input.trackId }

              const fence: WriteFence = {
                reference,
                ownerToken,
                ownedSources: owned,
                aliases: [...references.values()],
                additionalGuard: sql`(${ctx.fence}) AND (${fresh.success.liveGuard})`,
                preserveLinks: true,
              }

              const sourceGuard = canonicalSourceWriteGuard(fence)

              const noPlatformCollisions =
                additions.length === 0
                  ? sql`1`
                  : sql.join(
                      additions.map(
                        ({ link }) => sql`NOT EXISTS (SELECT 1 FROM music_entity_links
                WHERE entity_type='track' AND entityId=${input.trackId} AND platform=${link.platform})`,
                      ),
                      sql` AND `,
                    )

              const sourceLink = sql`EXISTS (SELECT 1 FROM music_entity_links WHERE entity_type='track'
              AND entityId=${input.trackId} AND platform='spotify' AND status='verified' AND url=${exactUrl}
              AND json_valid(metadata) AND json_extract(metadata,'$.confidence')='exact_source')`

              const changed = additions.length > 0
              const revision = input.expectedRevision + (changed ? 1 : 0)

              const rootWinner = sql`EXISTS (SELECT 1 FROM music_tracks WHERE id=${input.trackId}
              AND revision=${revision} AND last_operation_id=${ctx.attemptId})`

              const live = sql`(${ctx.fence}) AND (${fresh.success.liveGuard})`
              const preCompletion = sql`(${live}) AND (${rootWinner}) AND (${sourceGuard}) AND (${sourceLink})`
              const dependent: WriteFence = { ...fence, additionalGuard: preCompletion }

              const statements = [
                ctx.prepare(sql`UPDATE music_tracks SET revision=revision+${changed ? 1 : 0},
              last_operation_id=${ctx.attemptId} ${changed ? sql`,updatedAt=${now}` : sql``}
              WHERE id=${input.trackId} AND revision=${input.expectedRevision}
                AND (${live}) AND (${sourceGuard}) AND (${sourceLink}) AND (${noPlatformCollisions})
                ${changed ? sql`AND revision<${Number.MAX_SAFE_INTEGER}` : sql``}`),
                ctx.assert(preCompletion),
              ]

              const date = new Date(now)

              for (const item of additions) {
                const link: ScrapedLink = {
                  platform: item.link.platform,
                  url: item.link.url,
                  scrapedAt: date,
                  metadata: { discoveredBy: 'odesli', confidence: 'cross_platform' },
                }

                statements.push(linkStatement(db, reference, link, dependent, date))
              }

              if (additions.length > 0)
                for (const item of references.values())
                  statements.push(aliasStatement(db, item, dependent, date))

              const linkAssertions = additions.map(
                ({ link }) => sql`EXISTS (SELECT 1 FROM music_entity_links
              WHERE entity_type='track' AND entityId=${input.trackId} AND platform=${link.platform}
                AND url=${link.url} AND status='verified')`,
              )

              const aliasAssertions =
                additions.length > 0
                  ? [...references.values()].map(
                      (item) =>
                        sql`EXISTS (SELECT 1 FROM music_source_aliases WHERE normalized_url=${item.normalizedUrl} AND source_key=${item.sourceKey})`,
                    )
                  : []

              const prepared = sql`(${preCompletion}) ${linkAssertions.length ? sql`AND (${sql.join(linkAssertions, sql` AND `)})` : sql``}
              ${aliasAssertions.length ? sql`AND (${sql.join(aliasAssertions, sql` AND `)})` : sql``}`

              statements.push(ctx.assert(prepared))

              if (owned.length > 0) statements.push(completionStatement(db, dependent, date, date))

              const completedSources = sql.join(
                [...references.values()].map(
                  (item) => sql`EXISTS (
              SELECT 1 FROM music_source_identities WHERE source_key=${item.sourceKey}
                AND state='resolved' AND entity_type='track' AND entity_id=${input.trackId})`,
                ),
                sql` AND `,
              )

              const afterCompletion = sql`(${live}) AND (${rootWinner}) AND (${sourceLink}) AND (${completedSources})
              ${linkAssertions.length ? sql`AND (${sql.join(linkAssertions, sql` AND `)})` : sql``}
              ${aliasAssertions.length ? sql`AND (${sql.join(aliasAssertions, sql` AND `)})` : sql``}`

              statements.push(ctx.assert(afterCompletion))
              const stageArtwork = !skip && input.artworkDelivery === 'best_effort'

              if (stageArtwork)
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
              const coupled = input.coupled.build({ ctx, fence: afterCompletion })
              statements.push(...coupled.statements)

              const stage = stageArtwork
                ? sql`EXISTS (SELECT 1 FROM mcp_operation_artwork WHERE operation_id=${ctx.operationId}
              AND entity_type='track' AND entity_id=${input.trackId} AND catalogue_revision=${revision}
              AND source_identity_key=${source.success.sourceKey} AND phase='pending')`
                : sql`1`

              return {
                statements,
                assertApplied: sql`(${afterCompletion}) AND (${stage}) AND (${coupled.assertApplied})`,
                outcome: {
                  result: {
                    trackId: input.trackId,
                    insertedCount,
                    links: resolvedLinks,
                    artwork: stageArtwork ? 'pending' : 'preserved',
                    coupled: coupled.result,
                  },
                  revision,
                  access: { entityType: 'track', entityId: input.trackId },
                },
              }
            },
          }),
        catch: () => ({ status: 'unavailable' }) as const,
      }).pipe(Effect.catch((error) => Effect.succeed(error)))
    })

    return yield* work.pipe(
      Effect.ensuring(
        Effect.suspend(() =>
          repository.release(
            owned.map((item) => item.sourceKey),
            ownerToken,
          ),
        ).pipe(Effect.catch(() => Effect.logWarning('Track source claim cleanup failed'))),
      ),
    )
  })
}
