import { and, eq, ne, sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Predicate, Result, Schema } from 'effect'

import { Database, type DatabaseClient } from '@/db/layer'
import { musicLabelsTable } from '@/db/music-entity.schema'
import { releasesTable, type InsertRelease } from '@/db/release.schema'
import { entityLabelsTable } from '@/db/tags.schema'
import {
  ConflictError,
  DatabaseError,
  NotFoundError,
  S3Error,
  ValidationError,
  getErrorMessage,
} from '@/errors'
import type { UnauthorizedError } from '@/errors'
import { requireCreatorOrAdmin } from '@/lib/authorization'
import { canonicalContentTags } from '@/lib/content-tags'
import { validateCanonicalContent } from '@/lib/mdx'
import { omitUndefined } from '@/lib/omit-undefined'
import type { OperationPreparation, OperationResult } from '@/mcp/operations/store'
import type { ConfigService } from '@/services/config.service'
import {
  creatorUploadUrl,
  verifyCreatorUploadObject,
  type CreatorUploadAsset,
} from '@/services/creator-command/media-assets'
import { recoverCreatorMediaPublication } from '@/services/creator-command/media-recovery'
import type { MediaPublication } from '@/services/media-publication'
import type { ObjectStoreClient } from '@/services/storage/object-store-client'
import { toSlug } from '@/services/to-slug'
import { ownsUploadKey } from '@/services/upload-policy'

import {
  buildReleaseUpdate,
  releaseLabelAccessGuard,
  releaseLabelExistsGuard,
} from './guarded-update'
import { validateReleaseUploadAssets } from './media-assets'
import {
  ReleaseOperationAccess,
  ReleaseOperationSummary,
  type ReleaseAuthoringOperationOptions,
  type ReleaseAuthoringTarget,
} from './operation'

export interface ReleaseStreamingLink {
  readonly platform: string
  readonly url: string
}

export interface ReleaseCreateData {
  readonly title: string
  readonly slug?: string
  readonly description?: string | null
  readonly content: string
  readonly labelId: string
  readonly releaseDate: Date
  readonly tags?: ReadonlyArray<string>
  readonly streamingLinks?: ReadonlyArray<ReleaseStreamingLink>
}

export interface ReleaseMetadataPatch {
  readonly title?: string
  readonly description?: string | null
  readonly slug?: string
  readonly content?: string
  readonly tags?: ReadonlyArray<string>
  readonly labelId?: string
  readonly releaseDate?: Date
  readonly streamingLinks?: ReadonlyArray<ReleaseStreamingLink>
}

export interface ReleaseArtworkReplacement {
  readonly thumbnail?: CreatorUploadAsset
}

type ReleaseRow = typeof releasesTable.$inferSelect

type ReleaseAuthoringReady = {
  readonly status: 'ready'
  readonly data: Partial<InsertRelease>
  readonly summary: ReleaseOperationSummary
  readonly existing: ReleaseRow
  readonly tags?: ReadonlyArray<string>
  readonly uploadAssets?: ReadonlyArray<CreatorUploadAsset>
}

type ReleaseAuthoringPreparation =
  | ReleaseAuthoringReady
  | { readonly status: 'conflict' | 'not_found' | 'invalid_input' | 'unavailable' }

type ReleaseAuthoringError =
  | DatabaseError
  | S3Error
  | ValidationError
  | ConflictError
  | NotFoundError
  | UnauthorizedError

const releaseTargetCondition = (target: ReleaseAuthoringTarget) =>
  'id' in target ? eq(releasesTable.id, target.id) : eq(releasesTable.slug, target.slug)

const loadReleaseTarget = (db: DatabaseClient, target: ReleaseAuthoringTarget) =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .select()
        .from(releasesTable)
        .where(releaseTargetCondition(target))
        .limit(1)

      return rows[0]
    },
    catch: (error) =>
      new DatabaseError({
        message: `Failed to load release: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'releases',
      }),
  })

const loadLabel = (db: DatabaseClient, labelId: string) =>
  Effect.gen(function* () {
    const rows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: musicLabelsTable.id })
          .from(musicLabelsTable)
          .where(eq(musicLabelsTable.id, labelId))
          .limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to load label: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'music_labels',
        }),
    })

    const label = rows[0]

    if (!label)
      return yield* new NotFoundError({
        message: 'Label not found',
        resource: 'label',
        id: labelId,
      })

    return label
  })

const mapReleasePreparationFailure = (
  failure: ReleaseAuthoringError,
  markDenied: () => void,
): { readonly status: 'conflict' | 'not_found' | 'invalid_input' | 'unavailable' } =>
  Match.value(failure).pipe(
    Match.tag('NotFoundError', () => ({ status: 'not_found' as const })),
    Match.tag('ConflictError', () => ({ status: 'conflict' as const })),
    Match.tag('ValidationError', () => ({ status: 'invalid_input' as const })),
    Match.tag('UnauthorizedError', () => {
      markDenied()

      return { status: 'invalid_input' as const }
    }),
    Match.tag('DatabaseError', 'S3Error', () => ({ status: 'unavailable' as const })),
    Match.exhaustive,
  )

const executeReleaseAuthoringOperation = (options: {
  readonly db: DatabaseClient
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: ReleaseAuthoringTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: ReleaseAuthoringOperationOptions
  readonly prepare: (
    existing: ReleaseRow,
    role: string,
  ) => Effect.Effect<ReleaseAuthoringPreparation, ReleaseAuthoringError>
}) =>
  Effect.gen(function* () {
    const { db, operation } = options
    const run = Effect.runPromiseWith(yield* Effect.context<Database>())

    let liveGuard: SQL | undefined
    let currentRole = ''
    let deniedDuringPrepare = false

    const markDenied = () => {
      deniedDuringPrepare = true
    }

    const result = yield* Effect.tryPromise({
      try: () =>
        operation.store.execute({
          key: operation.key,
          normalizedInput: operation.normalizedInput,
          now: operation.now,
          authorize: async (outcome) => {
            const auth = await operation.authorize(outcome)

            if (!auth.allowed) return false
            liveGuard = auth.liveGuard
            currentRole = auth.role

            if (!outcome) {
              const rows = await db
                .select({ id: releasesTable.id, labelId: releasesTable.labelId })
                .from(releasesTable)
                .where(releaseTargetCondition(options.target))
                .limit(1)

              if (!rows[0]) return true

              const permitted = await run(
                Effect.result(
                  requireCreatorOrAdmin('label', rows[0].labelId, options.userId, currentRole),
                ),
              )

              if (Result.isFailure(permitted)) {
                if (Predicate.isTagged(permitted.failure, 'UnauthorizedError')) return false
                throw permitted.failure
              }

              return true
            }

            if (
              !Schema.is(ReleaseOperationAccess)(outcome.access) ||
              outcome.access.actorId !== options.userId
            )
              return false

            const rows = await db
              .select({ id: releasesTable.id, labelId: releasesTable.labelId })
              .from(releasesTable)
              .where(eq(releasesTable.id, outcome.access.targetId))
              .limit(1)

            if (!rows[0]) return false

            const permitted = await run(
              Effect.result(
                requireCreatorOrAdmin('label', rows[0].labelId, options.userId, currentRole),
              ),
            )

            if (Result.isFailure(permitted)) {
              if (Predicate.isTagged(permitted.failure, 'UnauthorizedError')) return false
              throw permitted.failure
            }

            return true
          },
          prepare: async () => {
            if (!liveGuard) return { status: 'unavailable' }
            const guard = liveGuard

            const prepared = await run(
              Effect.result(
                Effect.gen(function* () {
                  const existing = yield* loadReleaseTarget(db, options.target)

                  if (!existing)
                    return { status: 'not_found' as const } satisfies ReleaseAuthoringPreparation

                  yield* requireCreatorOrAdmin(
                    'label',
                    existing.labelId,
                    options.userId,
                    currentRole,
                  )

                  if (
                    existing.revision !== options.expectedRevision ||
                    existing.revision === Number.MAX_SAFE_INTEGER
                  )
                    return { status: 'conflict' as const } satisfies ReleaseAuthoringPreparation

                  return yield* options.prepare(existing, currentRole)
                }),
              ),
            )

            if (Result.isFailure(prepared))
              return mapReleasePreparationFailure(prepared.failure, markDenied)

            const ready = prepared.success

            if (ready.status !== 'ready') return ready

            if (!operation.verifyResultFits(ready.summary)) return { status: 'invalid_input' }

            return {
              status: 'ready' as const,
              build: (ctx) => {
                const save = buildReleaseUpdate(db, ready.existing, options.userId, ready.data, {
                  attemptId: ctx.attemptId,
                  now: new Date(Math.max(operation.now, ready.existing.updatedAt.getTime() + 1)),
                  allowAdmin: true,
                  guard: ctx.fence,
                  liveGuard: guard,
                  tags: ready.tags,
                  uploadAssets: ready.uploadAssets,
                })

                return {
                  statements: [ctx.prepare(save.update.getSQL()), ...save.writes.map(ctx.prepare)],
                  assertApplied: sql`${ctx.fence} AND ${save.authorized}`,
                  outcome: {
                    result: ready.summary,
                    revision: ready.summary.revision,
                    access: { actorId: options.userId, targetId: ready.summary.id },
                  },
                }
              },
            }
          },
        }),
      catch: () =>
        new DatabaseError({
          message: 'Failed atomic release authoring operation',
          operation: 'transaction',
          table: 'releases',
        }),
    })

    if (result.status === 'invalid_input' && deniedDuringPrepare)
      return { status: 'access_denied' as const }

    if (result.status !== 'applied' && result.status !== 'replayed') return result

    const summary = yield* Schema.decodeUnknownEffect(ReleaseOperationSummary)(
      result.outcome.result,
    ).pipe(
      Effect.mapError(
        () =>
          new S3Error({
            message: 'Release command receipt decode failed',
            operation: 'publish media',
          }),
      ),
    )

    yield* recoverReleasePublication({
      db,
      media: options.media,
      userId: options.userId,
      operation,
      result,
      targetId: summary.id,
    })

    return result
  })

const recoverReleasePublication = (options: {
  readonly db: DatabaseClient
  readonly media: MediaPublication
  readonly userId: string
  readonly operation: ReleaseAuthoringOperationOptions
  readonly result: Extract<OperationResult, { readonly status: 'applied' | 'replayed' }>
  readonly targetId: string
}) =>
  Effect.gen(function* () {
    const auth = yield* Effect.tryPromise({
      try: () => options.operation.authorize(options.result.outcome),
      catch: () =>
        new S3Error({
          message: 'Media publication authority unavailable',
          operation: 'publish media',
        }),
    })

    if (!auth.allowed)
      return yield* new S3Error({
        message: 'Media publication access denied',
        operation: 'publish media',
      })

    const rows = yield* Effect.tryPromise({
      try: () =>
        options.db
          .select()
          .from(releasesTable)
          .where(eq(releasesTable.id, options.targetId))
          .limit(1),
      catch: () =>
        new S3Error({
          message: 'Media publication target unavailable',
          operation: 'publish media',
        }),
    })

    const row = rows[0]

    if (row && !row.draft) {
      const authorize = Effect.gen(function* () {
        const current = yield* Effect.tryPromise({
          try: () => options.operation.authorize(options.result.outcome),
          catch: () =>
            new S3Error({
              message: 'Media publication authority unavailable',
              operation: 'publish media',
            }),
        })

        if (!current.allowed)
          return yield* new S3Error({
            message: 'Media publication access denied',
            operation: 'publish media',
          })

        return yield* requireCreatorOrAdmin(
          'label',
          row.labelId,
          options.userId,
          current.role,
        ).pipe(
          Effect.provideService(Database, options.db),
          Effect.mapError(
            () =>
              new S3Error({
                message: 'Media publication access denied',
                operation: 'publish media',
              }),
          ),
        )
      })

      yield* authorize
      yield* recoverCreatorMediaPublication({
        media: options.media,
        current: row,
        actor: { userId: options.userId, userRole: auth.role, credential: undefined },
        authorize,
      })
    }

    return yield* Effect.void
  })

export const createReleaseOperation = (options: {
  readonly db: DatabaseClient
  readonly actorId: string
  readonly data: ReleaseCreateData
  readonly operation: ReleaseAuthoringOperationOptions
}) =>
  Effect.gen(function* () {
    const { db, operation } = options
    const run = Effect.runPromiseWith(yield* Effect.context<Database>())

    let liveGuard: SQL | undefined
    let currentRole = ''
    let deniedDuringPrepare = false

    const markDenied = () => {
      deniedDuringPrepare = true
    }

    const result = yield* Effect.tryPromise({
      try: () =>
        operation.store.execute({
          key: operation.key,
          normalizedInput: operation.normalizedInput,
          now: operation.now,
          authorize: async (outcome) => {
            const auth = await operation.authorize(outcome)

            if (!auth.allowed) return false
            liveGuard = auth.liveGuard
            currentRole = auth.role

            if (!outcome) return true

            if (
              !Schema.is(ReleaseOperationAccess)(outcome.access) ||
              outcome.access.actorId !== options.actorId
            )
              return false

            const rows = await db
              .select({ id: releasesTable.id, labelId: releasesTable.labelId })
              .from(releasesTable)
              .where(eq(releasesTable.id, outcome.access.targetId))
              .limit(1)

            if (!rows[0]) return false

            const permitted = await run(
              Effect.result(
                requireCreatorOrAdmin('label', rows[0].labelId, options.actorId, currentRole),
              ),
            )

            if (Result.isFailure(permitted)) {
              if (Predicate.isTagged(permitted.failure, 'UnauthorizedError')) return false
              throw permitted.failure
            }

            return true
          },
          prepare: async (): Promise<OperationPreparation> => {
            if (!liveGuard) return { status: 'unavailable' }

            const validated = await run(
              Effect.result(
                Effect.gen(function* () {
                  yield* validateCanonicalContent(options.data.content)

                  if (!Number.isFinite(options.data.releaseDate.getTime()))
                    return yield* new ValidationError({ message: 'Choose a valid release date.' })

                  const label = yield* loadLabel(db, options.data.labelId)

                  yield* requireCreatorOrAdmin('label', label.id, options.actorId, currentRole)

                  const slug = options.data.slug ?? toSlug(options.data.title)

                  const existingSlug = yield* Effect.tryPromise({
                    try: () =>
                      db
                        .select({ id: releasesTable.id })
                        .from(releasesTable)
                        .where(eq(releasesTable.slug, slug))
                        .limit(1),
                    catch: (error) =>
                      new DatabaseError({
                        message: `Failed to validate release slug: ${getErrorMessage(error)}`,
                        operation: 'select',
                        table: 'releases',
                      }),
                  })

                  if (existingSlug.length > 0)
                    return {
                      status: 'conflict' as const,
                    } satisfies ReleaseAuthoringPreparation

                  const id = crypto.randomUUID()

                  const summary = {
                    id,
                    revision: 0,
                    state: 'unpublished' as const,
                  } satisfies ReleaseOperationSummary

                  if (!operation.verifyResultFits(summary))
                    return { status: 'invalid_input' } satisfies ReleaseAuthoringPreparation

                  const tags =
                    options.data.tags === undefined
                      ? undefined
                      : canonicalContentTags(options.data.tags)

                  return {
                    status: 'ready' as const,
                    summary,
                    slug,
                    guard: liveGuard,
                    tags,
                  }
                }),
              ),
            )

            if (Result.isFailure(validated))
              return mapReleasePreparationFailure(validated.failure, markDenied)

            const ready = validated.success

            if (ready.status !== 'ready') return ready

            return {
              status: 'ready' as const,
              build: (ctx) => {
                const baseGuard = sql`${ctx.fence} AND ${ready.guard}
                  AND ${releaseLabelAccessGuard(db, options.actorId, options.data.labelId)}
                  AND ${releaseLabelExistsGuard(db, options.data.labelId)}`

                const won = sql`EXISTS(SELECT 1 FROM releases WHERE id=${ready.summary.id} AND last_operation_id=${ctx.attemptId})`
                const authorized = sql`${baseGuard} AND ${won}`

                const tags = ready.tags ?? []

                const streamingLinks =
                  options.data.streamingLinks === undefined
                    ? null
                    : JSON.stringify(options.data.streamingLinks)

                const tagWrites = tags.flatMap((name, position) => [
                  ctx.prepare(
                    sql`INSERT INTO labels(id,kind,name)
                      SELECT ${crypto.randomUUID()},'tag',${name}
                      WHERE ${baseGuard} AND ${won} AND NOT EXISTS
                        (SELECT 1 FROM labels WHERE kind='tag' AND name=${name})`,
                  ),
                  ctx.prepare(
                    sql`INSERT INTO entity_labels(entity_type,entity_id,label_id,position)
                      SELECT 'release',${ready.summary.id},id,${position}
                      FROM labels WHERE kind='tag' AND name=${name} AND ${authorized}`,
                  ),
                ])

                return {
                  statements: [
                    ctx.prepare(sql`INSERT INTO releases
                      (id,title,slug,description,thumbnailUrl,bannerImageUrl,content,draft,createdAt,updatedAt,revision,last_operation_id,labelId,releaseDate,streamingLinks)
                      SELECT ${ready.summary.id},${options.data.title},${ready.slug},
                        ${options.data.description ?? null},NULL,NULL,${options.data.content},1,
                        ${operation.now},${operation.now},0,${ctx.attemptId},
                        ${options.data.labelId},${options.data.releaseDate.getTime()},${streamingLinks}
                      WHERE ${baseGuard} AND NOT EXISTS
                        (SELECT 1 FROM releases WHERE slug=${ready.slug})`),
                    ...tagWrites,
                  ],
                  assertApplied: sql`${authorized}
                    AND (SELECT count(*) FROM entity_labels
                      WHERE entity_type='release' AND entity_id=${ready.summary.id})=${tags.length}`,
                  outcome: {
                    result: ready.summary,
                    revision: 0,
                    access: { actorId: options.actorId, targetId: ready.summary.id },
                  },
                }
              },
            }
          },
        }),
      catch: () =>
        new DatabaseError({
          message: 'Failed atomic release creation',
          operation: 'transaction',
          table: 'releases',
        }),
    })

    if (result.status === 'invalid_input' && deniedDuringPrepare)
      return { status: 'access_denied' as const }

    return result
  })

export const updateReleaseMetadataOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: ReleaseAuthoringTarget
  readonly userId: string
  readonly patch: ReleaseMetadataPatch
  readonly expectedRevision: number
  readonly operation: ReleaseAuthoringOperationOptions
}) =>
  executeReleaseAuthoringOperation({
    ...options,
    prepare: (existing, role) =>
      Effect.gen(function* () {
        const { patch } = options

        if (patch.content !== undefined) yield* validateCanonicalContent(patch.content)

        if (patch.tags !== undefined && patch.tags.length > 50)
          return yield* new ValidationError({ message: 'Too many release tags.' })

        if (patch.releaseDate !== undefined && !Number.isFinite(patch.releaseDate.getTime()))
          return yield* new ValidationError({ message: 'Choose a valid release date.' })

        if (patch.slug !== undefined && patch.slug !== existing.slug) {
          const slug = patch.slug

          const conflicts = yield* Effect.tryPromise({
            try: () =>
              options.db
                .select({ id: releasesTable.id })
                .from(releasesTable)
                .where(and(eq(releasesTable.slug, slug), ne(releasesTable.id, existing.id)))
                .limit(1),
            catch: (error) =>
              new DatabaseError({
                message: `Failed to validate release slug: ${getErrorMessage(error)}`,
                operation: 'select',
                table: 'releases',
              }),
          })

          if (conflicts.length > 0)
            return yield* new ConflictError({
              message: 'Release with this slug already exists',
              resource: 'release',
            })
        }

        if (patch.labelId !== undefined && patch.labelId !== existing.labelId) {
          const destinationLabel = yield* loadLabel(options.db, patch.labelId)

          yield* requireCreatorOrAdmin('label', destinationLabel.id, options.userId, role).pipe(
            Effect.provideService(Database, options.db),
          )
        }

        const fields: Partial<InsertRelease> = {}

        if (patch.title !== undefined) fields.title = patch.title

        if (patch.description !== undefined) fields.description = patch.description

        if (patch.slug !== undefined) fields.slug = patch.slug

        if (patch.content !== undefined) fields.content = patch.content

        if (patch.labelId !== undefined) fields.labelId = patch.labelId

        if (patch.releaseDate !== undefined) fields.releaseDate = patch.releaseDate

        if (patch.streamingLinks !== undefined)
          fields.streamingLinks = patch.streamingLinks.map((link) => ({
            platform: link.platform,
            url: link.url,
          }))

        const publication = yield* options.media(
          { ...fields, draft: existing.draft },
          { userId: options.userId, userRole: role, credential: undefined },
          existing,
        )

        const { tags: _ignoredTags, ...data } = publication.data

        return omitUndefined({
          status: 'ready' as const,
          data,
          existing,
          summary: {
            id: existing.id,
            revision: existing.revision + 1,
            state: existing.draft ? ('unpublished' as const) : ('published' as const),
          },
          tags: patch.tags,
        })
      }),
  })

export const publishReleaseOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: ReleaseAuthoringTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: ReleaseAuthoringOperationOptions
}) =>
  executeReleaseAuthoringOperation({
    ...options,
    prepare: (existing, role) =>
      Effect.gen(function* () {
        if (!existing.draft)
          return { status: 'conflict' as const } satisfies ReleaseAuthoringPreparation

        const publication = yield* options.media(
          { draft: false } satisfies Partial<InsertRelease>,
          { userId: options.userId, userRole: role, credential: undefined },
          existing,
        )

        const data = publication.data

        return {
          status: 'ready' as const,
          data,
          existing,
          summary: {
            id: existing.id,
            revision: existing.revision + 1,
            state: 'published' as const,
          },
        }
      }),
  })

export const unpublishReleaseOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: ReleaseAuthoringTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: ReleaseAuthoringOperationOptions
}) =>
  executeReleaseAuthoringOperation({
    ...options,
    prepare: (existing) =>
      Effect.gen(function* () {
        if (existing.draft)
          return { status: 'conflict' as const } satisfies ReleaseAuthoringPreparation

        return {
          status: 'ready' as const,
          data: { draft: true } satisfies Partial<InsertRelease>,
          existing,
          summary: {
            id: existing.id,
            revision: existing.revision + 1,
            state: 'unpublished' as const,
          },
        }
      }),
  })

export const replaceReleaseArtworkOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: ReleaseAuthoringTarget
  readonly userId: string
  readonly replacement: ReleaseArtworkReplacement
  readonly expectedRevision: number
  readonly operation: ReleaseAuthoringOperationOptions
}) =>
  executeReleaseAuthoringOperation({
    ...options,
    prepare: (existing, role) =>
      Effect.gen(function* () {
        const asset = options.replacement.thumbnail

        if (!asset)
          return { status: 'invalid_input' as const } satisfies ReleaseAuthoringPreparation

        if (
          asset.assetType !== 'image' ||
          asset.bucket !== options.config.buckets.userContent ||
          !ownsUploadKey(options.userId, asset.key)
        )
          return { status: 'invalid_input' as const } satisfies ReleaseAuthoringPreparation

        const objectOk = yield* verifyCreatorUploadObject(options.store, asset)

        if (!objectOk)
          return { status: 'invalid_input' as const } satisfies ReleaseAuthoringPreparation

        const available = yield* validateReleaseUploadAssets(options.db, {
          ownerId: options.userId,
          targetId: existing.id,
          assets: [asset],
          now: options.operation.now,
        })

        if (!available)
          return { status: 'invalid_input' as const } satisfies ReleaseAuthoringPreparation

        const publication = yield* options.media(
          {
            thumbnailUrl: creatorUploadUrl(options.config, asset.key),
            draft: existing.draft,
          } satisfies Partial<InsertRelease>,
          { userId: options.userId, userRole: role, credential: undefined },
          existing,
        )

        const data = publication.data

        return {
          status: 'ready' as const,
          data,
          existing,
          summary: {
            id: existing.id,
            revision: existing.revision + 1,
            state: existing.draft ? ('unpublished' as const) : ('published' as const),
          },
          uploadAssets: [asset],
        }
      }),
  })

export const deleteReleaseOperation = (options: {
  readonly db: DatabaseClient
  readonly target: ReleaseAuthoringTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: ReleaseAuthoringOperationOptions
}) =>
  Effect.gen(function* () {
    const { db, operation } = options
    const run = Effect.runPromiseWith(yield* Effect.context<Database>())

    let liveGuard: SQL | undefined
    let currentRole = ''
    let deniedDuringPrepare = false

    const result = yield* Effect.tryPromise({
      try: () =>
        operation.store.execute({
          key: operation.key,
          normalizedInput: operation.normalizedInput,
          now: operation.now,
          authorize: async (outcome) => {
            const auth = await operation.authorize(outcome)

            if (!auth.allowed) return false
            liveGuard = auth.liveGuard
            currentRole = auth.role

            if (!outcome) {
              const rows = await db
                .select({ id: releasesTable.id, labelId: releasesTable.labelId })
                .from(releasesTable)
                .where(releaseTargetCondition(options.target))
                .limit(1)

              if (!rows[0]) return true

              const permitted = await run(
                Effect.result(
                  requireCreatorOrAdmin('label', rows[0].labelId, options.userId, currentRole),
                ),
              )

              if (Result.isFailure(permitted)) {
                if (Predicate.isTagged(permitted.failure, 'UnauthorizedError')) return false
                throw permitted.failure
              }

              return true
            }

            if (
              !Schema.is(ReleaseOperationAccess)(outcome.access) ||
              outcome.access.actorId !== options.userId
            )
              return false

            const rows = await db
              .select({ id: releasesTable.id, labelId: releasesTable.labelId })
              .from(releasesTable)
              .where(eq(releasesTable.id, outcome.access.targetId))
              .limit(1)

            if (!rows[0]) return true

            const permitted = await run(
              Effect.result(
                requireCreatorOrAdmin('label', rows[0].labelId, options.userId, currentRole),
              ),
            )

            if (Result.isFailure(permitted)) {
              if (Predicate.isTagged(permitted.failure, 'UnauthorizedError')) return false
              throw permitted.failure
            }

            return true
          },
          prepare: async () => {
            if (!liveGuard) return { status: 'unavailable' }
            const guard = liveGuard

            const prepared = await run(
              Effect.result(
                Effect.gen(function* () {
                  const existing = yield* loadReleaseTarget(db, options.target)

                  if (!existing)
                    return { status: 'not_found' as const } satisfies ReleaseAuthoringPreparation

                  yield* requireCreatorOrAdmin(
                    'label',
                    existing.labelId,
                    options.userId,
                    currentRole,
                  )

                  if (
                    existing.revision !== options.expectedRevision ||
                    existing.revision === Number.MAX_SAFE_INTEGER
                  )
                    return { status: 'conflict' as const } satisfies ReleaseAuthoringPreparation

                  const summary = {
                    id: existing.id,
                    revision: existing.revision + 1,
                    state: 'deleted' as const,
                  } satisfies ReleaseOperationSummary

                  if (!operation.verifyResultFits(summary))
                    return { status: 'invalid_input' } satisfies ReleaseAuthoringPreparation

                  return {
                    status: 'ready' as const,
                    existing,
                    summary,
                    guard,
                  }
                }),
              ),
            )

            if (Result.isFailure(prepared))
              return mapReleasePreparationFailure(prepared.failure, () => {
                deniedDuringPrepare = true
              })

            const ready = prepared.success

            if (ready.status !== 'ready') return ready

            return {
              status: 'ready' as const,
              build: (ctx) => {
                const save = buildReleaseUpdate(
                  db,
                  ready.existing,
                  options.userId,
                  {},
                  {
                    attemptId: ctx.attemptId,
                    now: new Date(Math.max(operation.now, ready.existing.updatedAt.getTime() + 1)),
                    allowAdmin: true,
                    guard: ctx.fence,
                    liveGuard: ready.guard,
                  },
                )

                const authorized = sql`${save.authorized}`

                const statements = [
                  ctx.prepare(save.update.getSQL()),
                  ctx.prepare(
                    db
                      .delete(entityLabelsTable)
                      .where(
                        and(
                          eq(entityLabelsTable.entityType, 'release'),
                          eq(entityLabelsTable.entityId, ready.existing.id),
                          save.authorized,
                        ),
                      )
                      .getSQL(),
                  ),
                  ctx.assert(authorized),
                  ctx.prepare(
                    db
                      .delete(releasesTable)
                      .where(and(eq(releasesTable.id, ready.existing.id), authorized))
                      .getSQL(),
                  ),
                ]

                return {
                  statements,
                  assertApplied: sql`${ctx.fence}
                    AND ${ready.guard}
                    AND NOT EXISTS(SELECT 1 FROM releases WHERE id=${ready.existing.id})`,
                  outcome: {
                    result: ready.summary,
                    revision: ready.summary.revision,
                    access: { actorId: options.userId, targetId: ready.existing.id },
                  },
                }
              },
            }
          },
        }),
      catch: () =>
        new DatabaseError({
          message: 'Failed atomic release deletion',
          operation: 'transaction',
          table: 'releases',
        }),
    })

    if (result.status === 'invalid_input' && deniedDuringPrepare)
      return { status: 'access_denied' as const }

    return result
  })
