import { and, eq, ne, sql, type SQL } from 'drizzle-orm'
import { Effect, Match, Predicate, Result, Schema } from 'effect'

import { audioTable, type InsertAudio } from '@/db/audio.schema'
import { Database, type DatabaseClient } from '@/db/layer'
import { showsTable, showCreators } from '@/db/show.schema'
import { ConflictError, DatabaseError, S3Error, ValidationError, getErrorMessage } from '@/errors'
import type { NotFoundError, UnauthorizedError } from '@/errors'
import { requireCreatorOrAdmin } from '@/lib/authorization'
import { omitUndefined } from '@/lib/omit-undefined'
import type { OperationResult } from '@/mcp/operations/store'
import { validateAudioArtists } from '@/services/audio-artists'
import type { AudioEditTarget } from '@/services/audio.service'
import type { ConfigService } from '@/services/config.service'
import type { MediaPublication } from '@/services/media-publication'
import type { ObjectStoreClient } from '@/services/storage/object-store-client'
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
} from './operation'
import { validateCreatorUserIds } from './user-validation'

export interface AudioMetadataPatch {
  readonly title?: string
  readonly description?: string | null
  readonly slug?: string
  readonly tags?: ReadonlyArray<string>
  readonly artistIds?: ReadonlyArray<string>
  readonly creatorIds?: ReadonlyArray<string>
  readonly showId?: string | null
  readonly episodeNumber?: number | null
}

export interface AudioMediaReplacement {
  readonly audio?: CreatorUploadAsset
  readonly thumbnail?: CreatorUploadAsset
  readonly banner?: CreatorUploadAsset
}

type AudioRow = typeof audioTable.$inferSelect

type AudioAuthoringReady = {
  readonly status: 'ready'
  readonly data: Partial<InsertAudio>
  readonly summary: CreatorOperationSummary
  readonly existing: AudioRow
  readonly tags?: ReadonlyArray<string>
  readonly artistIds?: ReadonlyArray<string>
  readonly creatorIds?: ReadonlyArray<string>
  readonly uploadAssets?: ReadonlyArray<CreatorUploadAsset>
}

type AudioAuthoringPreparation =
  | AudioAuthoringReady
  | { readonly status: 'conflict' | 'not_found' | 'invalid_input' | 'unavailable' }

type AudioAuthoringError =
  | DatabaseError
  | S3Error
  | ValidationError
  | ConflictError
  | NotFoundError
  | UnauthorizedError

const audioTargetCondition = (type: 'mix', target: AudioEditTarget) =>
  and(
    eq(audioTable.type, type),
    'id' in target ? eq(audioTable.id, target.id) : eq(audioTable.slug, target.slug),
  )

const loadAudioTarget = (db: DatabaseClient, type: 'mix', target: AudioEditTarget) =>
  Effect.tryPromise({
    try: async () => {
      const rows = await db
        .select()
        .from(audioTable)
        .where(audioTargetCondition(type, target))
        .limit(1)

      return rows[0]
    },
    catch: (error) =>
      new DatabaseError({
        message: `Failed to load audio: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'audio',
      }),
  })

const validateShowAssignment = (
  db: DatabaseClient,
  options: {
    readonly showId: string
    readonly userId: string
    readonly role: string
    readonly existingShowId: string | null
  },
) =>
  Effect.gen(function* () {
    if (options.existingShowId === options.showId) return yield* Effect.void

    const shows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: showsTable.id })
          .from(showsTable)
          .where(eq(showsTable.id, options.showId))
          .limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to validate show: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'shows',
        }),
    })

    if (shows.length !== 1)
      return yield* new ValidationError({ message: 'Choose an existing show.' })

    if (options.role === 'admin') return yield* Effect.void

    const membership = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ showId: showCreators.showId })
          .from(showCreators)
          .where(
            and(
              eq(showCreators.showId, options.showId),
              eq(showCreators.creatorId, options.userId),
            ),
          )
          .limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to validate show membership: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'show_creators',
        }),
    })

    if (membership.length !== 1)
      return yield* new ValidationError({ message: 'Choose a show you host.' })

    return yield* Effect.void
  })

const mapPreparationFailure = (
  failure: AudioAuthoringError,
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

const executeAudioAuthoringOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly type: 'mix'
  readonly target: AudioEditTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
  readonly prepare: (
    existing: AudioRow,
    role: string,
  ) => Effect.Effect<AudioAuthoringPreparation, AudioAuthoringError>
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
                .select({ id: audioTable.id })
                .from(audioTable)
                .where(audioTargetCondition(options.type, options.target))
                .limit(1)

              if (!rows[0]) return true

              const permitted = await run(
                Effect.result(
                  requireCreatorOrAdmin('audio', rows[0].id, options.userId, currentRole),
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
              .select({ id: audioTable.id })
              .from(audioTable)
              .where(
                and(eq(audioTable.id, outcome.access.targetId), eq(audioTable.type, options.type)),
              )
              .limit(1)

            if (!rows[0]) return false

            const permitted = await run(
              Effect.result(
                requireCreatorOrAdmin('audio', rows[0].id, options.userId, currentRole),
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
                  const existing = yield* loadAudioTarget(db, options.type, options.target)

                  if (!existing)
                    return { status: 'not_found' as const } satisfies AudioAuthoringPreparation

                  yield* requireCreatorOrAdmin('audio', existing.id, options.userId, currentRole)

                  if (
                    existing.revision !== options.expectedRevision ||
                    existing.revision === Number.MAX_SAFE_INTEGER
                  )
                    return { status: 'conflict' as const } satisfies AudioAuthoringPreparation

                  return yield* options.prepare(existing, currentRole)
                }),
              ),
            )

            if (Result.isFailure(prepared))
              return mapPreparationFailure(prepared.failure, markDenied)

            const ready = prepared.success

            if (ready.status !== 'ready') return ready

            if (!operation.verifyResultFits(ready.summary)) return { status: 'invalid_input' }

            return {
              status: 'ready' as const,
              build: (ctx) => {
                const save = buildCreatorUpdate(
                  db,
                  'audio',
                  ready.existing,
                  options.userId,
                  ready.data,
                  {
                    attemptId: ctx.attemptId,
                    now: new Date(Math.max(operation.now, ready.existing.updatedAt.getTime() + 1)),
                    allowAdmin: true,
                    guard: and(ctx.fence, eq(audioTable.type, options.type)),
                    liveGuard: guard,
                    tags: ready.tags,
                    artistIds: ready.artistIds,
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
          message: 'Failed atomic audio authoring operation',
          operation: 'transaction',
          table: 'audio',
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

    yield* recoverAudioPublication({
      db,
      media: options.media,
      type: options.type,
      userId: options.userId,
      operation,
      result,
      targetId: summary.id,
    })

    return result
  })

const recoverAudioPublication = (options: {
  readonly db: DatabaseClient
  readonly media: MediaPublication
  readonly type: 'mix'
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
        options.db
          .select()
          .from(audioTable)
          .where(and(eq(audioTable.id, options.targetId), eq(audioTable.type, options.type)))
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

        return yield* requireCreatorOrAdmin('audio', row.id, options.userId, current.role).pipe(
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

export const updateAudioMetadataOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: AudioEditTarget
  readonly userId: string
  readonly patch: AudioMetadataPatch
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  executeAudioAuthoringOperation({
    ...options,
    type: 'mix',
    prepare: (existing, role) =>
      Effect.gen(function* () {
        const { patch } = options

        if (patch.tags !== undefined && patch.tags.length > 50)
          return yield* new ValidationError({ message: 'Too many mix tags.' })

        if (patch.slug !== undefined && patch.slug !== existing.slug) {
          const slug = patch.slug

          const conflicts = yield* Effect.tryPromise({
            try: () =>
              options.db
                .select({ id: audioTable.id })
                .from(audioTable)
                .where(
                  and(
                    eq(audioTable.type, 'mix'),
                    eq(audioTable.slug, slug),
                    ne(audioTable.id, existing.id),
                  ),
                )
                .limit(1),
            catch: (error) =>
              new DatabaseError({
                message: `Failed to validate mix slug: ${getErrorMessage(error)}`,
                operation: 'select',
                table: 'audio',
              }),
          })

          if (conflicts.length > 0)
            return yield* new ConflictError({
              message: 'Mix with this slug already exists',
              resource: 'audio',
            })
        }

        yield* validateAudioArtists(patch.artistIds).pipe(
          Effect.provideService(Database, options.db),
        )
        yield* validateCreatorUserIds(
          options.db,
          patch.creatorIds,
          'Choose existing creators for this mix.',
        )

        if (patch.showId !== undefined && patch.showId !== null)
          yield* validateShowAssignment(options.db, {
            showId: patch.showId,
            userId: options.userId,
            role,
            existingShowId: existing.showId,
          })

        const fields: Partial<InsertAudio> = {}

        if (patch.title !== undefined) fields.title = patch.title

        if (patch.description !== undefined) fields.description = patch.description

        if (patch.slug !== undefined) fields.slug = patch.slug

        if (patch.showId !== undefined) fields.showId = patch.showId

        if (patch.episodeNumber !== undefined) fields.episodeNumber = patch.episodeNumber

        const mediaInput: Partial<InsertAudio> = {
          ...fields,
          draft: existing.draft,
        }

        const publication = yield* options.media(
          mediaInput,
          { userId: options.userId, userRole: role, credential: undefined },
          existing,
        )

        const { tags: _ignoredTags, artistIds: _ignoredArtists, ...data } = publication.data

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
          artistIds: patch.artistIds,
          creatorIds: patch.creatorIds,
        })
      }),
  })

export const publishAudioMixOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: AudioEditTarget
  readonly userId: string
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  executeAudioAuthoringOperation({
    ...options,
    type: 'mix',
    prepare: (existing, role) =>
      Effect.gen(function* () {
        if (!existing.draft)
          return { status: 'conflict' as const } satisfies AudioAuthoringPreparation

        const publication = yield* options.media(
          { draft: false } satisfies Partial<InsertAudio>,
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

export const replaceAudioMediaOperation = (options: {
  readonly db: DatabaseClient
  readonly config: ConfigService
  readonly store: ObjectStoreClient
  readonly media: MediaPublication
  readonly target: AudioEditTarget
  readonly userId: string
  readonly replacement: AudioMediaReplacement
  readonly expectedRevision: number
  readonly operation: CreatorAuthoringOperationOptions
}) =>
  executeAudioAuthoringOperation({
    ...options,
    type: 'mix',
    prepare: (existing, role) =>
      Effect.gen(function* () {
        const { replacement } = options

        const entries = [
          replacement.audio ? { asset: replacement.audio, kind: 'audio' as const } : undefined,
          replacement.thumbnail
            ? { asset: replacement.thumbnail, kind: 'thumbnail' as const }
            : undefined,
          replacement.banner ? { asset: replacement.banner, kind: 'banner' as const } : undefined,
        ].flatMap((entry) => (entry ? [entry] : []))

        if (entries.length === 0)
          return { status: 'invalid_input' as const } satisfies AudioAuthoringPreparation

        for (const entry of entries) {
          const expectedType = entry.kind === 'audio' ? 'audio' : 'image'

          if (
            entry.asset.assetType !== expectedType ||
            entry.asset.bucket !== options.config.buckets.userContent ||
            !ownsUploadKey(options.userId, entry.asset.key)
          )
            return { status: 'invalid_input' as const } satisfies AudioAuthoringPreparation

          const objectOk = yield* verifyCreatorUploadObject(options.store, entry.asset)

          if (!objectOk)
            return { status: 'invalid_input' as const } satisfies AudioAuthoringPreparation
        }

        const assets = entries.map(({ asset }) => asset)

        const available = yield* validateCreatorUploadAssets(options.db, {
          ownerId: options.userId,
          targetTable: 'audio',
          targetId: existing.id,
          assets,
          now: options.operation.now,
        })

        if (!available)
          return { status: 'invalid_input' as const } satisfies AudioAuthoringPreparation

        const fields: Partial<InsertAudio> = {}

        if (replacement.audio) fields.url = creatorUploadUrl(options.config, replacement.audio.key)

        if (replacement.thumbnail)
          fields.thumbnailUrl = creatorUploadUrl(options.config, replacement.thumbnail.key)

        if (replacement.banner)
          fields.bannerImageUrl = creatorUploadUrl(options.config, replacement.banner.key)

        const publication = yield* options.media(
          { ...fields, draft: existing.draft },
          { userId: options.userId, userRole: role, credential: undefined },
          existing,
        )

        const { tags: _ignoredTags, artistIds: _ignoredArtists, ...data } = publication.data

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
