import { and, eq, ne, sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Predicate, Result, Schema } from 'effect'

import { Database, type DatabaseClient } from '@/db/layer'
import { showsTable, showCreators, type InsertShow } from '@/db/show.schema'
import { ConflictError, DatabaseError, S3Error, getErrorMessage } from '@/errors'
import type { NotFoundError, UnauthorizedError, ValidationError } from '@/errors'
import { requireCreatorOrAdmin } from '@/lib/authorization'
import { canonicalContentTags } from '@/lib/content-tags'
import { validateCanonicalContent } from '@/lib/mdx'
import { omitUndefined } from '@/lib/omit-undefined'
import type { OperationPreparation, OperationResult } from '@/mcp/operations/store'
import type { ConfigService } from '@/services/config.service'
import type { MediaPublication } from '@/services/media-publication'
import type { ObjectStoreClient } from '@/services/storage/object-store-client'
import { toSlug } from '@/services/to-slug'
import { ownsUploadKey } from '@/services/upload-policy'

import { buildCreatorUpdate } from './guarded-update'
import {
  creatorUploadUrl,
  validateCreatorUploadAssets,
  verifyCreatorUploadObject,
  type CreatorUploadAsset,
} from './media-assets'
import { recoverCreatorMediaPublication } from './media-recovery'
import {
  CreatorOperationAccess,
  CreatorOperationSummary,
  type CreatorAuthoringOperationOptions,
  type CreatorAuthoringTarget,
} from './operation'
import { validateCreatorUserIds } from './user-validation'

export interface ShowCreateData {
  readonly title: string
  readonly slug?: string
  readonly description?: string | null
  readonly content: string
  readonly tags?: ReadonlyArray<string>
  readonly hostIds?: ReadonlyArray<string>
}

export interface ShowMetadataPatch {
  readonly title?: string
  readonly description?: string | null
  readonly slug?: string
  readonly content?: string
  readonly tags?: ReadonlyArray<string>
  readonly hostIds?: ReadonlyArray<string>
}

export interface ShowArtworkReplacement {
  readonly thumbnail?: CreatorUploadAsset
  readonly banner?: CreatorUploadAsset
}

type ShowRow = typeof showsTable.$inferSelect

type ShowAuthoringReady = {
  readonly status: 'ready'
  readonly data: Partial<InsertShow>
  readonly summary: CreatorOperationSummary
  readonly existing: ShowRow
  readonly tags?: ReadonlyArray<string>
  readonly creatorIds?: ReadonlyArray<string>
  readonly uploadAssets?: ReadonlyArray<CreatorUploadAsset>
}

type ShowAuthoringPreparation =
  | ShowAuthoringReady
  | { readonly status: 'conflict' | 'not_found' | 'invalid_input' | 'unavailable' }

type ShowAuthoringError =
  | DatabaseError
  | S3Error
  | ValidationError
  | ConflictError
  | NotFoundError
  | UnauthorizedError

const showTargetCondition = (target: CreatorAuthoringTarget) =>
  'id' in target ? eq(showsTable.id, target.id) : eq(showsTable.slug, target.slug)

const runWithDatabase = <A, E>(db: DatabaseClient, effect: Effect.Effect<A, E, Database>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(Database, db)))

const mapShowPreparationFailure = (
  failure: ShowAuthoringError,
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

const executeShowAuthoringOperation = (options: {
  readonly db: DatabaseClient
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: CreatorAuthoringTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
  readonly prepare: (
    existing: ShowRow,
    role: string,
  ) => Effect.Effect<ShowAuthoringPreparation, ShowAuthoringError>
}) =>
  Effect.gen(function* () {
    const { db, operation } = options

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
                .select({ id: showsTable.id })
                .from(showsTable)
                .where(showTargetCondition(options.target))
                .limit(1)

              if (!rows[0]) return true

              const permitted = await runWithDatabase(
                db,
                Effect.result(
                  requireCreatorOrAdmin('show', rows[0].id, options.userId, currentRole),
                ),
              )

              if (Result.isFailure(permitted)) {
                if (Predicate.isTagged(permitted.failure, 'UnauthorizedError')) return false
                throw permitted.failure
              }

              return true
            }

            if (
              !Schema.is(CreatorOperationAccess)(outcome.access) ||
              outcome.access.actorId !== options.userId
            )
              return false

            const rows = await db
              .select({ id: showsTable.id })
              .from(showsTable)
              .where(eq(showsTable.id, outcome.access.targetId))
              .limit(1)

            if (!rows[0]) return false

            const permitted = await runWithDatabase(
              db,
              Effect.result(requireCreatorOrAdmin('show', rows[0].id, options.userId, currentRole)),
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

            const prepared = await runWithDatabase(
              db,
              Effect.result(
                Effect.gen(function* () {
                  const rows = yield* Effect.tryPromise({
                    try: () =>
                      db
                        .select()
                        .from(showsTable)
                        .where(showTargetCondition(options.target))
                        .limit(1),
                    catch: (error) =>
                      new DatabaseError({
                        message: `Failed to load show: ${getErrorMessage(error)}`,
                        operation: 'select',
                        table: 'shows',
                      }),
                  })

                  const existing = rows[0]

                  if (!existing)
                    return { status: 'not_found' as const } satisfies ShowAuthoringPreparation

                  yield* requireCreatorOrAdmin('show', existing.id, options.userId, currentRole)

                  if (
                    existing.revision !== options.expectedRevision ||
                    existing.revision === Number.MAX_SAFE_INTEGER
                  )
                    return { status: 'conflict' as const } satisfies ShowAuthoringPreparation

                  return yield* options.prepare(existing, currentRole)
                }),
              ),
            )

            if (Result.isFailure(prepared))
              return mapShowPreparationFailure(prepared.failure, markDenied)

            const ready = prepared.success

            if (ready.status !== 'ready') return ready

            if (!operation.verifyResultFits(ready.summary)) return { status: 'invalid_input' }

            return {
              status: 'ready' as const,
              build: (ctx) => {
                const save = buildCreatorUpdate(
                  db,
                  'show',
                  ready.existing,
                  options.userId,
                  ready.data,
                  {
                    attemptId: ctx.attemptId,
                    now: new Date(Math.max(operation.now, ready.existing.updatedAt.getTime() + 1)),
                    allowAdmin: true,
                    guard: ctx.fence,
                    liveGuard: guard,
                    tags: ready.tags,
                    creatorIds: ready.creatorIds,
                    uploadAssets: ready.uploadAssets,
                  },
                )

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
          message: 'Failed atomic show authoring operation',
          operation: 'transaction',
          table: 'shows',
        }),
    })

    if (result.status === 'invalid_input' && deniedDuringPrepare)
      return { status: 'access_denied' as const }

    if (result.status !== 'applied' && result.status !== 'replayed') return result

    const summary = yield* Schema.decodeUnknownEffect(CreatorOperationSummary)(
      result.outcome.result,
    ).pipe(
      Effect.mapError(
        () =>
          new S3Error({
            message: 'Creator command receipt decode failed',
            operation: 'publish media',
          }),
      ),
    )

    yield* recoverShowPublication({
      db,
      media: options.media,
      userId: options.userId,
      operation,
      result,
      targetId: summary.id,
    })

    return result
  })

const recoverShowPublication = (options: {
  readonly db: DatabaseClient
  readonly media: MediaPublication
  readonly userId: string
  readonly operation: CreatorAuthoringOperationOptions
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
        options.db.select().from(showsTable).where(eq(showsTable.id, options.targetId)).limit(1),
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

        return yield* requireCreatorOrAdmin('show', row.id, options.userId, current.role).pipe(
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

export const createShowOperation = (options: {
  readonly db: DatabaseClient
  readonly actorId: string
  readonly data: ShowCreateData
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  Effect.gen(function* () {
    const { db, operation } = options
    let liveGuard: SQL | undefined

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

            if (!outcome) return true

            if (
              !Schema.is(CreatorOperationAccess)(outcome.access) ||
              outcome.access.actorId !== options.actorId
            )
              return false

            const rows = await db
              .select({ id: showsTable.id })
              .from(showsTable)
              .innerJoin(showCreators, eq(showCreators.showId, showsTable.id))
              .where(
                and(
                  eq(showsTable.id, outcome.access.targetId),
                  eq(showCreators.creatorId, options.actorId),
                ),
              )
              .limit(1)

            return rows.length === 1
          },
          prepare: async (): Promise<OperationPreparation> => {
            if (!liveGuard) return { status: 'unavailable' }
            const guard = liveGuard

            const validated = await runWithDatabase(
              db,
              Effect.result(
                Effect.gen(function* () {
                  yield* validateCanonicalContent(options.data.content)

                  const hostIds = [...new Set([options.actorId, ...(options.data.hostIds ?? [])])]
                  yield* validateCreatorUserIds(db, hostIds, 'Choose existing show hosts.')

                  const slug = options.data.slug ?? toSlug(options.data.title)

                  const existingSlug = yield* Effect.tryPromise({
                    try: () =>
                      db
                        .select({ id: showsTable.id })
                        .from(showsTable)
                        .where(eq(showsTable.slug, slug))
                        .limit(1),
                    catch: (error) =>
                      new DatabaseError({
                        message: `Failed to validate show slug: ${getErrorMessage(error)}`,
                        operation: 'select',
                        table: 'shows',
                      }),
                  })

                  if (existingSlug.length > 0)
                    return { status: 'conflict' as const } satisfies ShowAuthoringPreparation

                  const id = crypto.randomUUID()

                  const summary = {
                    id,
                    slug,
                    title: options.data.title,
                    draft: true,
                    revision: 0,
                  }

                  if (!operation.verifyResultFits(summary))
                    return { status: 'invalid_input' } satisfies ShowAuthoringPreparation

                  const tags =
                    options.data.tags === undefined
                      ? undefined
                      : canonicalContentTags(options.data.tags)

                  return {
                    status: 'ready' as const,
                    summary,
                    guard,
                    hostIds,
                    tags,
                  }
                }),
              ),
            )

            if (Result.isFailure(validated))
              return mapShowPreparationFailure(validated.failure, () => {})

            const ready = validated.success

            if (ready.status !== 'ready') return ready

            return {
              status: 'ready' as const,
              build: (ctx) => {
                const won = sql`EXISTS(SELECT 1 FROM shows WHERE id=${ready.summary.id} AND last_operation_id=${ctx.attemptId})`
                const baseGuard = sql`${ctx.fence} AND ${ready.guard}`
                const authorized = sql`${baseGuard} AND ${won}`
                const tags = ready.tags ?? []

                const tagWrites = tags.flatMap((name, position) => [
                  ctx.prepare(
                    sql`INSERT INTO labels(id,kind,name)
                      SELECT ${crypto.randomUUID()},'tag',${name}
                      WHERE ${baseGuard} AND ${won} AND NOT EXISTS
                        (SELECT 1 FROM labels WHERE kind='tag' AND name=${name})`,
                  ),
                  ctx.prepare(
                    sql`INSERT INTO entity_labels(entity_type,entity_id,label_id,position)
                      SELECT 'show',${ready.summary.id},id,${position}
                      FROM labels WHERE kind='tag' AND name=${name} AND ${authorized}`,
                  ),
                ])

                return {
                  statements: [
                    ctx.prepare(sql`INSERT INTO shows
                      (id,title,slug,description,thumbnailUrl,bannerImageUrl,content,draft,createdAt,updatedAt,revision,last_operation_id)
                      SELECT ${ready.summary.id},${ready.summary.title},${ready.summary.slug},
                        ${options.data.description ?? null},NULL,NULL,${options.data.content},1,
                        ${operation.now},${operation.now},0,${ctx.attemptId}
                      WHERE ${baseGuard} AND NOT EXISTS
                        (SELECT 1 FROM shows WHERE slug=${ready.summary.slug})`),
                    ...ready.hostIds.map((creatorId) =>
                      ctx.prepare(
                        sql`INSERT INTO show_creators(showId,creatorId)
                          SELECT ${ready.summary.id},${creatorId} WHERE ${authorized}`,
                      ),
                    ),
                    ...tagWrites,
                  ],
                  assertApplied: sql`${authorized}
                    AND EXISTS(SELECT 1 FROM show_creators WHERE showId=${ready.summary.id})
                    AND (SELECT count(*) FROM show_creators WHERE showId=${ready.summary.id})=${ready.hostIds.length}
                    AND (SELECT count(*) FROM entity_labels
                      WHERE entity_type='show' AND entity_id=${ready.summary.id})=${tags.length}`,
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
          message: 'Failed atomic show creation',
          operation: 'transaction',
          table: 'shows',
        }),
    })

    if (result.status !== 'applied' && result.status !== 'replayed') return result

    return result
  })

export const updateShowMetadataOperation = (options: {
  readonly db: DatabaseClient
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: CreatorAuthoringTarget
  readonly userId: string
  readonly patch: ShowMetadataPatch
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  executeShowAuthoringOperation({
    ...options,
    prepare: (existing, role) =>
      Effect.gen(function* () {
        const { patch } = options

        if (patch.content !== undefined) yield* validateCanonicalContent(patch.content)

        if (patch.slug !== undefined && patch.slug !== existing.slug) {
          const slug = patch.slug

          const conflicts = yield* Effect.tryPromise({
            try: () =>
              options.db
                .select({ id: showsTable.id })
                .from(showsTable)
                .where(and(eq(showsTable.slug, slug), ne(showsTable.id, existing.id)))
                .limit(1),
            catch: (error) =>
              new DatabaseError({
                message: `Failed to validate show slug: ${getErrorMessage(error)}`,
                operation: 'select',
                table: 'shows',
              }),
          })

          if (conflicts.length > 0)
            return yield* new ConflictError({
              message: 'Show with this slug already exists',
              resource: 'show',
            })
        }

        yield* validateCreatorUserIds(options.db, patch.hostIds, 'Choose existing show hosts.')

        const fields: Partial<InsertShow> = {}

        if (patch.title !== undefined) fields.title = patch.title

        if (patch.description !== undefined) fields.description = patch.description

        if (patch.slug !== undefined) fields.slug = patch.slug

        if (patch.content !== undefined) fields.content = patch.content

        const mediaInput: Partial<InsertShow> = {
          ...fields,
          draft: existing.draft,
        }

        const publication = yield* options.media(
          mediaInput,
          { userId: options.userId, userRole: role, credential: undefined },
          existing,
        )

        const data = publication.data

        return omitUndefined({
          status: 'ready' as const,
          data,
          existing,
          summary: {
            id: existing.id,
            slug: patch.slug ?? existing.slug,
            title: patch.title ?? existing.title,
            draft: existing.draft,
            revision: existing.revision + 1,
          },
          tags: patch.tags,
          creatorIds: patch.hostIds,
        })
      }),
  })

export const publishShowOperation = (options: {
  readonly db: DatabaseClient
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: CreatorAuthoringTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  executeShowAuthoringOperation({
    ...options,
    prepare: (existing, role) =>
      Effect.gen(function* () {
        if (!existing.draft)
          return { status: 'conflict' as const } satisfies ShowAuthoringPreparation

        const publication = yield* options.media(
          { draft: false } satisfies Partial<InsertShow>,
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
            slug: existing.slug,
            title: existing.title,
            draft: false,
            revision: existing.revision + 1,
          },
        }
      }),
  })

export const replaceShowArtworkOperation = (options: {
  readonly db: DatabaseClient
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly config: ConfigService
  readonly target: CreatorAuthoringTarget
  readonly userId: string
  readonly replacement: ShowArtworkReplacement
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  executeShowAuthoringOperation({
    ...options,
    prepare: (existing, role) =>
      Effect.gen(function* () {
        const { replacement } = options

        const entries = [
          replacement.thumbnail
            ? { asset: replacement.thumbnail, kind: 'thumbnail' as const }
            : undefined,
          replacement.banner ? { asset: replacement.banner, kind: 'banner' as const } : undefined,
        ].flatMap((entry) => (entry ? [entry] : []))

        if (entries.length === 0)
          return { status: 'invalid_input' as const } satisfies ShowAuthoringPreparation

        for (const entry of entries) {
          if (
            entry.asset.assetType !== 'image' ||
            entry.asset.bucket !== options.config.buckets.userContent ||
            !ownsUploadKey(options.userId, entry.asset.key)
          )
            return { status: 'invalid_input' as const } satisfies ShowAuthoringPreparation

          const objectOk = yield* verifyCreatorUploadObject(options.store, entry.asset)

          if (!objectOk)
            return { status: 'invalid_input' as const } satisfies ShowAuthoringPreparation
        }

        const assets = entries.map(({ asset }) => asset)

        const available = yield* validateCreatorUploadAssets(options.db, {
          ownerId: options.userId,
          targetTable: 'shows',
          targetId: existing.id,
          assets,
          now: options.operation.now,
        })

        if (!available)
          return { status: 'invalid_input' as const } satisfies ShowAuthoringPreparation

        const fields: Partial<InsertShow> = {}

        if (replacement.thumbnail)
          fields.thumbnailUrl = creatorUploadUrl(options.config, replacement.thumbnail.key)

        if (replacement.banner)
          fields.bannerImageUrl = creatorUploadUrl(options.config, replacement.banner.key)

        const publication = yield* options.media(
          { ...fields, draft: existing.draft },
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
            slug: existing.slug,
            title: existing.title,
            draft: existing.draft,
            revision: existing.revision + 1,
          },
          uploadAssets: assets,
        }
      }),
  })
