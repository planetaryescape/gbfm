import { LINK_STATUS } from '@gbfm/core/status'
import { and, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { Data, Effect, Option } from 'effect'

import type { DatabaseClient } from '@/db/layer'
import {
  musicEntityLinksTable,
  musicSourceAliasesTable,
  musicSourceIdentitiesTable,
  musicSourceIdentityConflictsTable,
  type SelectMusicEntityLink,
  type SelectMusicSourceIdentity,
} from '@/db/music-entity.schema'
import { getErrorMessage } from '@/errors'
import type { ScrapedLink } from '@/services/music-link-scraper.service'

import { MusicIdentityAliasCollision, MusicIdentityBusy, MusicIdentityStorageError } from './errors'
import {
  canonicalObservedWriteStatements,
  canonicalSourceWriteGuard,
  type CanonicalMusicWrite,
} from './guarded-write-statements'
import { CanonicalImportPersistence } from './import-persistence'
import type { CanonicalMusicEntityType, ParsedMusicSource } from './music-source'
import {
  aliasStatement,
  completionStatement,
  entityExistenceGuard,
  entityInsertStatements,
  entityTable,
  linkStatement,
  type WriteFence,
  writeFenceGuard,
} from './repository-statements'

export type EntityReference = {
  readonly entityType: CanonicalMusicEntityType
  readonly entityId: string
}

export type EntityArtist = {
  readonly id: string
  readonly name: string
  readonly slug?: string
  readonly isNew: boolean
}

export type EntityRecord = {
  readonly entityType: CanonicalMusicEntityType
  readonly entityId: string
  readonly title: string
  readonly artistNames: ReadonlyArray<string>
  readonly artists: ReadonlyArray<EntityArtist>
  readonly imageUrl?: string | undefined
  readonly description?: string | undefined
  readonly trackNumber?: number | undefined
  readonly curatorId?: string | null | undefined
}

export type ClaimResult =
  | { readonly _tag: 'owned'; readonly result: 'miss' | 'reclaimed'; readonly claimAgeMs?: number }
  | { readonly _tag: 'resolved'; readonly reference: EntityReference }
  | { readonly _tag: 'busy'; readonly retryAfterMs: number; readonly claimAgeMs: number }

export const ClaimResult = Data.taggedEnum<ClaimResult>()

export type SettledClaim = Extract<ClaimResult, { readonly _tag: 'owned' | 'resolved' }>

export interface CanonicalCommit {
  readonly ownedSources: ReadonlyArray<ParsedMusicSource>
  readonly allSources: ReadonlyArray<ParsedMusicSource>
  readonly reference: EntityReference
  readonly entity?: EntityRecord
  readonly slug?: string
  readonly links: ReadonlyArray<ScrapedLink>
  readonly ownerToken: string
  readonly scrapedAt: Date
  readonly now: Date
}

const storageError = (operation: string, cause: unknown) =>
  new MusicIdentityStorageError({
    operation,
    message: getErrorMessage(cause),
  })

const unreachableEntityType = (entityType: never): never => {
  throw new Error(`Unexpected canonical music entity type: ${String(entityType)}`)
}

const resolvedReference = (identity: SelectMusicSourceIdentity): EntityReference | undefined => {
  if (
    identity.state !== 'resolved' ||
    !identity.entityId ||
    !identity.entityType ||
    !['artist', 'album', 'track', 'playlist'].includes(identity.entityType)
  ) {
    return undefined
  }

  const entityType = identity.entityType

  if (
    entityType === 'artist' ||
    entityType === 'album' ||
    entityType === 'track' ||
    entityType === 'playlist'
  ) {
    return { entityType, entityId: identity.entityId }
  }

  return undefined
}

export type EntityMetadataSnapshot = {
  readonly title: string
  readonly artistNames: ReadonlyArray<string> | null
  readonly imageUrl: string | null
  readonly description: string | null
}

export const metadataSnapshotFromRecord = (entity: EntityRecord): EntityMetadataSnapshot => ({
  title: entity.title,
  artistNames:
    entity.entityType === 'album' || entity.entityType === 'track'
      ? entity.artistNames.length > 0
        ? entity.artistNames
        : null
      : null,
  imageUrl: entity.imageUrl ?? null,
  description: entity.description ?? null,
})

const sqlDialect = new SQLiteSyncDialect()

const prepareSqlStatement = (db: DatabaseClient, statement: SQL) => {
  const query = sqlDialect.sqlToQuery(statement)

  return db.$client.prepare(query.sql).bind(...query.params)
}

const metadataSnapshotWrite = (
  reference: EntityReference,
  current: EntityMetadataSnapshot,
  desired: EntityMetadataSnapshot,
  expectedRevision: number,
): CanonicalMusicWrite => {
  switch (reference.entityType) {
    case 'artist':
      return {
        entityType: 'artist',
        entityId: reference.entityId,
        expectedRevision,
        current: { name: current.title, imageUrl: current.imageUrl },
        desired: { name: desired.title, imageUrl: desired.imageUrl },
      }
    case 'album':
    case 'track':
      return {
        entityType: reference.entityType,
        entityId: reference.entityId,
        expectedRevision,
        current: {
          title: current.title,
          coverImageUrl: current.imageUrl,
          artistNames: current.artistNames,
        },
        desired: {
          title: desired.title,
          coverImageUrl: desired.imageUrl,
          artistNames: desired.artistNames,
        },
      }
    case 'playlist':
      return {
        entityType: 'playlist',
        entityId: reference.entityId,
        expectedRevision,
        current: {
          title: current.title,
          description: current.description,
          coverImageUrl: current.imageUrl,
        },
        desired: {
          title: desired.title,
          description: desired.description,
          coverImageUrl: desired.imageUrl,
        },
      }
    default:
      return unreachableEntityType(reference.entityType)
  }
}

export class CanonicalMusicIdentityRepository {
  constructor(private readonly db: DatabaseClient) {}

  readonly lookup = (source: ParsedMusicSource) =>
    Effect.tryPromise({
      try: async () => {
        const aliases = await this.db
          .select({ identity: musicSourceIdentitiesTable })
          .from(musicSourceAliasesTable)
          .innerJoin(
            musicSourceIdentitiesTable,
            eq(musicSourceAliasesTable.sourceKey, musicSourceIdentitiesTable.sourceKey),
          )
          .where(eq(musicSourceAliasesTable.normalizedUrl, source.normalizedUrl))
          .limit(1)

        const aliasIdentity = aliases[0]?.identity

        if (aliasIdentity) return { aliasIdentity }

        const identities = await this.db
          .select()
          .from(musicSourceIdentitiesTable)
          .where(eq(musicSourceIdentitiesTable.sourceKey, source.sourceKey))
          .limit(1)

        return { identity: identities[0] }
      },
      catch: (cause) => storageError('lookup', cause),
    }).pipe(
      Effect.flatMap(({ aliasIdentity, identity }) =>
        aliasIdentity && aliasIdentity.sourceKey !== source.sourceKey
          ? Effect.fail(
              new MusicIdentityAliasCollision({
                normalizedUrl: source.normalizedUrl,
                expectedSourceKey: source.sourceKey,
                storedSourceKey: aliasIdentity.sourceKey,
              }),
            )
          : Effect.succeed(aliasIdentity ?? identity),
      ),
    )

  readonly claim = (
    source: ParsedMusicSource,
    ownerToken: string,
    now: Date,
    leaseMs: number,
  ): Effect.Effect<ClaimResult, MusicIdentityStorageError> =>
    Effect.tryPromise({
      try: async () => {
        const leaseExpiresAt = new Date(now.getTime() + leaseMs)

        const inserted = await this.db
          .insert(musicSourceIdentitiesTable)
          .values({
            sourceKey: source.sourceKey,
            platform: source.platform,
            sourceEntityType: source.sourceEntityType,
            externalId: source.externalId,
            canonicalUrl: source.canonicalUrl,
            state: 'resolving',
            ownerToken,
            leaseExpiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoNothing()
          .returning({ sourceKey: musicSourceIdentitiesTable.sourceKey })

        if (inserted.length > 0) return ClaimResult.owned({ result: 'miss' })

        const reclaimed = await this.db
          .update(musicSourceIdentitiesTable)
          .set({ ownerToken, leaseExpiresAt, updatedAt: now })
          .where(
            and(
              eq(musicSourceIdentitiesTable.sourceKey, source.sourceKey),
              eq(musicSourceIdentitiesTable.state, 'resolving'),
              lt(musicSourceIdentitiesTable.leaseExpiresAt, now),
            ),
          )
          .returning()

        const reclaimedIdentity = reclaimed[0]

        if (reclaimedIdentity) {
          return ClaimResult.owned({
            result: 'reclaimed',
            claimAgeMs: Math.max(0, now.getTime() - reclaimedIdentity.createdAt.getTime()),
          })
        }

        const rows = await this.db
          .select()
          .from(musicSourceIdentitiesTable)
          .where(eq(musicSourceIdentitiesTable.sourceKey, source.sourceKey))
          .limit(1)

        const identity = rows[0]

        if (!identity) {
          return ClaimResult.busy({ retryAfterMs: leaseMs, claimAgeMs: 0 })
        }

        const reference = resolvedReference(identity)

        if (reference) return ClaimResult.resolved({ reference })

        const retryAfterMs = Math.max(
          1,
          (identity.leaseExpiresAt?.getTime() ?? now.getTime() + leaseMs) - now.getTime(),
        )

        return ClaimResult.busy({
          retryAfterMs,
          claimAgeMs: Math.max(0, now.getTime() - identity.createdAt.getTime()),
        })
      },
      catch: (cause) => storageError('claim', cause),
    })

  readonly renew = (
    sourceKeys: ReadonlyArray<string>,
    ownerToken: string,
    now: Date,
    leaseMs: number,
  ) =>
    Effect.tryPromise({
      try: () =>
        this.db
          .update(musicSourceIdentitiesTable)
          .set({ leaseExpiresAt: new Date(now.getTime() + leaseMs), updatedAt: now })
          .where(
            and(
              inArray(musicSourceIdentitiesTable.sourceKey, sourceKeys),
              eq(musicSourceIdentitiesTable.state, 'resolving'),
              eq(musicSourceIdentitiesTable.ownerToken, ownerToken),
            ),
          )
          .returning({ sourceKey: musicSourceIdentitiesTable.sourceKey }),
      catch: (cause) => storageError('renew', cause),
    })

  readonly release = (sourceKeys: ReadonlyArray<string>, ownerToken: string) => {
    if (sourceKeys.length === 0) return Effect.void

    return Effect.tryPromise({
      try: () =>
        this.db
          .delete(musicSourceIdentitiesTable)
          .where(
            and(
              inArray(musicSourceIdentitiesTable.sourceKey, sourceKeys),
              eq(musicSourceIdentitiesTable.state, 'resolving'),
              eq(musicSourceIdentitiesTable.ownerToken, ownerToken),
            ),
          ),
      catch: (cause) => storageError('release', cause),
    })
  }

  readonly removeOrphan = (reference: EntityReference) =>
    Effect.tryPromise({
      try: () =>
        this.db
          .delete(musicSourceIdentitiesTable)
          .where(
            and(
              eq(musicSourceIdentitiesTable.state, 'resolved'),
              eq(musicSourceIdentitiesTable.entityType, reference.entityType),
              eq(musicSourceIdentitiesTable.entityId, reference.entityId),
            ),
          ),
      catch: (cause) => storageError('removeOrphan', cause),
    })

  readonly touchAlias = (source: ParsedMusicSource, reference: EntityReference, now: Date) =>
    Effect.flatMap(this.lookup(source), () =>
      Effect.tryPromise({
        try: () => {
          const target = entityExistenceGuard(reference)

          return this.db.$client
            .prepare(`INSERT INTO music_source_aliases (
              normalized_url, source_key, first_seen_at, last_seen_at
            ) SELECT ?, ?, ?, ? WHERE ${target.sql}
              ON CONFLICT(normalized_url) DO UPDATE SET last_seen_at = excluded.last_seen_at
                WHERE source_key = excluded.source_key`)
            .bind(
              source.normalizedUrl,
              source.sourceKey,
              now.getTime(),
              now.getTime(),
              ...target.values,
            )
            .run()
        },
        catch: (cause) => storageError('touchAlias', cause),
      }),
    )

  readonly legacyCandidates = (source: ParsedMusicSource, entityType: CanonicalMusicEntityType) =>
    Effect.tryPromise({
      try: () =>
        this.db
          .select()
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, entityType),
              source.platform === 'other'
                ? or(
                    eq(musicEntityLinksTable.url, source.normalizedUrl),
                    eq(musicEntityLinksTable.url, source.canonicalUrl),
                  )
                : eq(musicEntityLinksTable.platform, source.platform),
            ),
          ),
      catch: (cause) => storageError('legacyCandidates', cause),
    })

  readonly linksFor = (reference: EntityReference) =>
    Effect.tryPromise({
      try: () =>
        this.db
          .select()
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, reference.entityType),
              eq(musicEntityLinksTable.entityId, reference.entityId),
            ),
          )
          .orderBy(musicEntityLinksTable.platform),
      catch: (cause) => storageError('linksFor', cause),
    })

  readonly linkById = (reference: EntityReference, linkId: string) =>
    Effect.tryPromise({
      try: async () => {
        const rows = await this.db
          .select()
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, reference.entityType),
              eq(musicEntityLinksTable.entityId, reference.entityId),
              eq(musicEntityLinksTable.id, linkId),
            ),
          )
          .limit(1)

        return rows[0]
      },
      catch: (cause) => storageError('linkById', cause),
    })

  readonly releaseLink = (input: {
    readonly reference: EntityReference
    readonly linkId: string
    readonly source?: ParsedMusicSource
    readonly action: 'reject' | 'delete'
    readonly verifiedBy?: string
    readonly metadata?: ScrapedLink['metadata']
    readonly now: Date
  }): Effect.Effect<
    SelectMusicEntityLink | undefined,
    MusicIdentityStorageError | MusicIdentityBusy
  > =>
    Effect.gen({ self: this }, function* () {
      const outcome = yield* Effect.tryPromise({
        try: async () => {
          const attemptId = crypto.randomUUID()
          const table = entityTable(input.reference.entityType)

          const sourceFence: WriteFence | undefined = input.source
            ? {
                ownedSources: [],
                aliases: [input.source],
                ownerToken: '',
                reference: input.reference,
              }
            : undefined

          const sourceGuard = sourceFence ? canonicalSourceWriteGuard(sourceFence) : sql`1`

          const linkExists = sql`EXISTS (
            SELECT 1 FROM music_entity_links
            WHERE id = ${input.linkId} AND entity_type = ${input.reference.entityType}
              AND entityId = ${input.reference.entityId}
          )`

          const update = prepareSqlStatement(
            this.db,
            sql`UPDATE ${sql.identifier(table)}
              SET revision = revision + 1, last_operation_id = ${attemptId}
              WHERE id = ${input.reference.entityId} AND revision < ${Number.MAX_SAFE_INTEGER}
                AND (${sourceGuard}) AND (${linkExists})`,
          )

          const winner = sql`EXISTS (
            SELECT 1 FROM ${sql.identifier(table)}
            WHERE id = ${input.reference.entityId} AND last_operation_id = ${attemptId}
          )`

          const statements: Array<D1PreparedStatement> = [update]

          if (input.source) {
            statements.push(
              prepareSqlStatement(
                this.db,
                sql`DELETE FROM music_source_identities
                  WHERE source_key = ${input.source.sourceKey} AND state = 'resolved'
                    AND entity_type = ${input.reference.entityType}
                    AND entity_id = ${input.reference.entityId}
                    AND (${winner}) AND (${sourceGuard})`,
              ),
            )
          }

          if (input.action === 'delete') {
            statements.push(
              prepareSqlStatement(
                this.db,
                sql`DELETE FROM music_entity_links
                  WHERE id = ${input.linkId} AND entity_type = ${input.reference.entityType}
                    AND entityId = ${input.reference.entityId} AND (${winner})`,
              ),
            )
          } else {
            statements.push(
              prepareSqlStatement(
                this.db,
                sql`UPDATE music_entity_links
                  SET status = 'rejected', verifiedBy = ${input.verifiedBy ?? null},
                    metadata = ${input.metadata ? JSON.stringify(input.metadata) : null},
                    updatedAt = ${input.now.getTime()}
                  WHERE id = ${input.linkId} AND entity_type = ${input.reference.entityType}
                    AND entityId = ${input.reference.entityId} AND (${winner})`,
              ),
            )
          }

          const results = await this.db.$client.batch(statements)

          if ((results[0]?.meta.changes ?? 0) === 0) return undefined

          if (input.action === 'delete') return { deleted: true as const }

          const rows = await this.db
            .select()
            .from(musicEntityLinksTable)
            .where(eq(musicEntityLinksTable.id, input.linkId))
            .limit(1)

          return { deleted: false as const, row: rows[0] }
        },
        catch: (cause) => storageError('releaseLink', cause),
      })

      if (!outcome) return yield* new MusicIdentityBusy({ retryAfterMs: 1000 })

      if (outcome.deleted) return undefined

      return outcome.row
    })

  readonly attachExistingLink = (input: {
    readonly reference: EntityReference
    readonly source: ParsedMusicSource
    readonly link: ScrapedLink
    readonly now: Date
  }): Effect.Effect<SelectMusicEntityLink | undefined, MusicIdentityStorageError> =>
    Effect.tryPromise({
      try: async () => {
        const { reference, source, link, now } = input
        const attemptId = crypto.randomUUID()

        const sourceFence: WriteFence = {
          ownedSources: [],
          aliases: [source],
          ownerToken: '',
          reference,
        }

        const sourceGuard = canonicalSourceWriteGuard(sourceFence)
        const table = entityTable(reference.entityType)

        const update = prepareSqlStatement(
          this.db,
          sql`UPDATE ${sql.identifier(table)}
            SET revision = revision + 1, last_operation_id = ${attemptId}
            WHERE id = ${reference.entityId} AND revision < ${Number.MAX_SAFE_INTEGER}
              AND (${sourceGuard})`,
        )

        const winner = sql`(${sourceGuard}) AND EXISTS (
          SELECT 1 FROM ${sql.identifier(table)}
          WHERE id = ${reference.entityId} AND last_operation_id = ${attemptId}
        )`

        const fence: WriteFence = { ...sourceFence, additionalGuard: winner }

        const results = await this.db.$client.batch([
          update,
          aliasStatement(this.db, source, fence, now),
          linkStatement(this.db, reference, link, fence, now),
        ])

        if ((results[0]?.meta.changes ?? 0) === 0) return undefined

        const rows = await this.db
          .select()
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, reference.entityType),
              eq(musicEntityLinksTable.entityId, reference.entityId),
              eq(musicEntityLinksTable.platform, link.platform),
            ),
          )
          .limit(1)

        return rows[0]
      },
      catch: (cause) => storageError('attachExistingLink', cause),
    })

  readonly upsertLink = (reference: EntityReference, link: ScrapedLink, now: Date) =>
    Effect.tryPromise({
      try: async () => {
        const target = entityExistenceGuard(reference)

        const result = await this.db.$client
          .prepare(`INSERT INTO music_entity_links (
            id, entity_type, entityId, platform, url, status, scrapedAt, verifiedAt, metadata, createdAt, updatedAt
          ) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${target.sql}
          ON CONFLICT(entity_type, entityId, platform) DO UPDATE SET
            url = excluded.url, status = excluded.status, scrapedAt = excluded.scrapedAt,
            verifiedAt = excluded.verifiedAt, metadata = excluded.metadata, updatedAt = excluded.updatedAt`)
          .bind(
            crypto.randomUUID(),
            reference.entityType,
            reference.entityId,
            link.platform,
            link.url,
            LINK_STATUS.VERIFIED,
            link.scrapedAt.getTime(),
            link.scrapedAt.getTime(),
            link.metadata ? JSON.stringify(link.metadata) : null,
            now.getTime(),
            now.getTime(),
            ...target.values,
          )
          .run()

        if ((result.meta.changes ?? 0) === 0) return []

        return this.db
          .select()
          .from(musicEntityLinksTable)
          .where(
            and(
              eq(musicEntityLinksTable.entityType, reference.entityType),
              eq(musicEntityLinksTable.entityId, reference.entityId),
              eq(musicEntityLinksTable.platform, link.platform),
            ),
          )
          .limit(1)
      },
      catch: (cause) => storageError('upsertLink', cause),
    })

  readonly commit = (input: CanonicalCommit) =>
    Effect.gen({ self: this }, function* () {
      const persistence = yield* Effect.serviceOption(CanonicalImportPersistence)

      const build = (additionalGuard?: SQL) => {
        const existingTarget = input.entity === undefined
        const directExistingTarget = existingTarget && Option.isNone(persistence)
        const attemptId = crypto.randomUUID()

        const baseFence: WriteFence = {
          ownedSources: input.ownedSources,
          aliases: input.allSources,
          ownerToken: input.ownerToken,
          reference: input.reference,
          additionalGuard,
          preserveLinks: Option.isSome(persistence),
        }

        const parentWinner = directExistingTarget
          ? sql`EXISTS (SELECT 1 FROM ${sql.identifier(entityTable(input.reference.entityType))}
            WHERE id=${input.reference.entityId} AND last_operation_id=${attemptId})`
          : undefined

        const fence: WriteFence = directExistingTarget
          ? {
              ...baseFence,
              additionalGuard: sql`(${additionalGuard ?? sql`1`}) AND (${parentWinner})`,
            }
          : baseFence

        const statements: Array<D1PreparedStatement> = []

        if (input.entity && input.slug) {
          statements.push(
            ...entityInsertStatements(this.db, input.entity, input.slug, fence, input.now),
          )
        }

        if (directExistingTarget) {
          const guard = writeFenceGuard(baseFence, true)

          statements.push(
            this.db.$client
              .prepare(`UPDATE ${entityTable(input.reference.entityType)}
                SET revision = revision + 1, last_operation_id = ?
                WHERE id = ? AND revision < ? AND ${guard.sql}`)
              .bind(attemptId, input.reference.entityId, Number.MAX_SAFE_INTEGER, ...guard.values),
          )
        }

        for (const link of input.links) {
          statements.push(linkStatement(this.db, input.reference, link, fence, input.now))
        }

        for (const source of input.allSources) {
          statements.push(aliasStatement(this.db, source, fence, input.now))
        }

        statements.push(completionStatement(this.db, fence, input.scrapedAt, input.now))

        return statements
      }

      if (Option.isSome(persistence)) return yield* persistence.value.commit(input, build)

      if (input.ownedSources.length === 0) return true

      return yield* Effect.tryPromise({
        try: async () => {
          const results = await this.db.$client.batch(build())

          return (results.at(-1)?.meta.changes ?? 0) === input.ownedSources.length
        },
        catch: (cause) => storageError('commit', cause),
      })
    })

  readonly updateArtwork = (input: {
    readonly reference: EntityReference
    readonly artworkUrl: string
    readonly expectedRevision: number
    readonly current: EntityMetadataSnapshot
    readonly sources: ReadonlyArray<ParsedMusicSource>
    readonly now: Date
  }) =>
    Effect.tryPromise({
      try: async () => {
        const { reference, artworkUrl, expectedRevision, current, sources, now } = input
        const attemptId = crypto.randomUUID()

        const sourceFence: WriteFence = {
          ownedSources: [],
          aliases: sources,
          ownerToken: '',
          reference,
        }

        const plan = canonicalObservedWriteStatements({
          write: metadataSnapshotWrite(
            reference,
            current,
            { ...current, imageUrl: artworkUrl },
            expectedRevision,
          ),
          sourceFence,
          now: now.getTime(),
          attemptId,
          prepare: (statement) => prepareSqlStatement(this.db, statement),
        })

        const results = await this.db.$client.batch(plan.statements)

        return (results[0]?.meta.changes ?? 0) > 0
      },
      catch: (cause) => storageError('updateArtwork', cause),
    })

  readonly recordConflict = (
    sourceKey: string,
    incumbent: EntityReference,
    candidate: EntityReference,
    reason: string,
    now: Date,
  ) =>
    Effect.tryPromise({
      try: () =>
        this.db
          .insert(musicSourceIdentityConflictsTable)
          .values({
            id: crypto.randomUUID(),
            sourceKey,
            incumbentEntityType: incumbent.entityType,
            incumbentEntityId: incumbent.entityId,
            candidateEntityType: candidate.entityType,
            candidateEntityId: candidate.entityId,
            reason,
            detectedAt: now,
          })
          .onConflictDoNothing(),
      catch: (cause) => storageError('recordConflict', cause),
    })

  readonly updateEntityMetadata = (input: {
    readonly entity: EntityRecord
    readonly current: EntityMetadataSnapshot
    readonly expectedRevision: number
    readonly links: ReadonlyArray<ScrapedLink>
    readonly linksChanged?: boolean | undefined
    readonly sources: ReadonlyArray<ParsedMusicSource>
    readonly ownedSources: ReadonlyArray<ParsedMusicSource>
    readonly ownerToken: string
    readonly now: Date
  }): Effect.Effect<boolean, MusicIdentityStorageError> =>
    Effect.tryPromise({
      try: async () => {
        const {
          entity,
          current,
          expectedRevision,
          links,
          linksChanged,
          sources,
          ownedSources,
          ownerToken,
          now,
        } = input

        const reference: EntityReference = {
          entityType: entity.entityType,
          entityId: entity.entityId,
        }

        const attemptId = crypto.randomUUID()

        const sourceFence: WriteFence = {
          ownedSources,
          aliases: sources,
          ownerToken,
          reference,
        }

        const plan = canonicalObservedWriteStatements({
          write: metadataSnapshotWrite(
            reference,
            current,
            metadataSnapshotFromRecord(entity),
            expectedRevision,
          ),
          sourceFence,
          now: now.getTime(),
          attemptId,
          prepare: (statement) => prepareSqlStatement(this.db, statement),
          forceChanged: linksChanged === true || ownedSources.length > 0,
        })

        const fence: WriteFence = {
          ...sourceFence,
          additionalGuard: plan.dependentFence,
        }

        const guard = writeFenceGuard(fence, true)
        const statements: Array<D1PreparedStatement> = [...plan.statements]

        for (const link of links) {
          statements.push(linkStatement(this.db, reference, link, fence, now))
        }

        for (const source of sources) {
          statements.push(aliasStatement(this.db, source, fence, now))
        }

        for (const source of sources) {
          statements.push(
            this.db.$client
              .prepare(`UPDATE music_source_identities SET last_scraped_at = ?, updated_at = ?
                WHERE source_key = ? AND state = 'resolved' AND entity_type = ?
                  AND entity_id = ? AND ${guard.sql}`)
              .bind(
                now.getTime(),
                now.getTime(),
                source.sourceKey,
                entity.entityType,
                entity.entityId,
                ...guard.values,
              ),
          )
        }

        const completionIndex = ownedSources.length > 0 ? statements.length : undefined

        if (completionIndex !== undefined)
          statements.push(completionStatement(this.db, fence, now, now))

        const results = await this.db.$client.batch(statements)
        const applied = (results[0]?.meta.changes ?? 0) > 0

        const completed =
          completionIndex === undefined
            ? true
            : (results[completionIndex]?.meta.changes ?? 0) === ownedSources.length

        return applied && completed
      },
      catch: (cause) => storageError('refresh', cause),
    })
}

export const asResolvedReference = resolvedReference
