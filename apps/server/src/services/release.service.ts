import { and, eq, exists, lte, sql, type SQL } from 'drizzle-orm'
import { Context, Effect, Layer, Option } from 'effect'

import { projectEntityLabels, replaceEntityLabels } from '@/db/labels'
import { Database } from '@/db/layer'
import { musicLabelsTable } from '@/db/music-entity.schema'
import {
  type InsertRelease,
  releasesTable,
  type SelectMdxCompiledRelease,
  type SelectRelease,
} from '@/db/release.schema'
import { entityLabelsTable } from '@/db/tags.schema'
import {
  ConflictError,
  DatabaseError,
  getErrorMessage,
  NotFoundError,
  UnauthorizedError,
  type ValidationError,
  type S3Error,
} from '@/errors'
import { requireCreatorOrAdmin } from '@/lib/authorization'
import { MdxService, validateCanonicalContent } from '@/lib/mdx'
import { CommandAuthority } from '@/mcp/command-authority'
import { prepareOperationStatement } from '@/mcp/operations/persistence'
import type { OperationResult } from '@/mcp/operations/store'
import { ConfigService } from '@/services/config.service'
import { makeMediaPublication, type MediaPublication } from '@/services/media-publication'
import { buildReleaseUpdate } from '@/services/release-command/guarded-update'
import type {
  ReleaseAuthoringOperationOptions,
  ReleaseAuthoringTarget,
} from '@/services/release-command/operation'
import {
  createReleaseOperation,
  deleteReleaseOperation,
  publishReleaseOperation,
  replaceReleaseArtworkOperation,
  unpublishReleaseOperation,
  updateReleaseMetadataOperation,
  type ReleaseArtworkReplacement,
  type ReleaseCreateData,
  type ReleaseMetadataPatch,
} from '@/services/release-command/release-authoring'
import { ObjectStoreClient } from '@/services/storage/object-store-client'

export interface ReleaseService {
  readonly getBySlug: (
    slug: string,
  ) => Effect.Effect<SelectMdxCompiledRelease, DatabaseError | NotFoundError>
  readonly getBySlugForEdit: (
    slug: string,
    userId: string,
    userRole: string,
  ) => Effect.Effect<SelectMdxCompiledRelease, DatabaseError | NotFoundError | UnauthorizedError>
  readonly create: (
    data: InsertRelease & { releaseDate: Date },
    userId: string,
    userRole: string,
  ) => Effect.Effect<
    SelectRelease,
    DatabaseError | NotFoundError | ConflictError | UnauthorizedError | ValidationError | S3Error
  >
  readonly update: (
    slug: string,
    userId: string,
    userRole: string,
    data: Partial<InsertRelease> & { releaseDate?: Date },
  ) => Effect.Effect<
    SelectMdxCompiledRelease,
    DatabaseError | NotFoundError | UnauthorizedError | ValidationError | ConflictError | S3Error
  >
  readonly delete: (
    slug: string,
    userId: string,
    userRole: string,
  ) => Effect.Effect<void, DatabaseError | NotFoundError | UnauthorizedError | ConflictError>
  readonly getByIdForEdit: (
    id: string,
    userId: string,
    userRole: string,
  ) => Effect.Effect<SelectMdxCompiledRelease, DatabaseError | NotFoundError | UnauthorizedError>
  readonly createOperation: (
    data: ReleaseCreateData,
    actorId: string,
    operation: ReleaseAuthoringOperationOptions,
  ) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  readonly updateMetadataOperation: (
    target: ReleaseAuthoringTarget,
    userId: string,
    patch: ReleaseMetadataPatch,
    expectedRevision: number,
    operation: ReleaseAuthoringOperationOptions,
  ) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  readonly publishOperation: (
    target: ReleaseAuthoringTarget,
    userId: string,
    expectedRevision: number,
    operation: ReleaseAuthoringOperationOptions,
  ) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  readonly unpublishOperation: (
    target: ReleaseAuthoringTarget,
    userId: string,
    expectedRevision: number,
    operation: ReleaseAuthoringOperationOptions,
  ) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  readonly replaceArtworkOperation: (
    target: ReleaseAuthoringTarget,
    userId: string,
    replacement: ReleaseArtworkReplacement,
    expectedRevision: number,
    operation: ReleaseAuthoringOperationOptions,
  ) => Effect.Effect<OperationResult, DatabaseError | S3Error>
  readonly deleteOperation: (
    target: ReleaseAuthoringTarget,
    userId: string,
    expectedRevision: number,
    operation: ReleaseAuthoringOperationOptions,
  ) => Effect.Effect<OperationResult, DatabaseError | S3Error>
}

export const ReleaseService = Context.Service<ReleaseService>('ReleaseService')

// SQLite CASE evaluates only the selected branch. Integer overflow aborts D1's entire batch,
// including earlier writes and trigger effects; a returned false/zero-row SELECT would not.
const assertBatch = (predicate: SQL) =>
  sql`SELECT CASE WHEN (${predicate}) THEN 1 ELSE abs(-9223372036854775808) END`

const legacyLiveGuard = Effect.fn('Release.legacyAuthority')(function* (userId: string) {
  const authority = yield* Effect.serviceOption(CommandAuthority)

  if (Option.isSome(authority)) {
    const checkpoint = yield* authority.value
      .checkpoint([])
      .pipe(
        Effect.mapError(() => new UnauthorizedError({ message: 'Release access denied.', userId })),
      )

    if (checkpoint.actorId !== userId)
      return yield* new UnauthorizedError({ message: 'Release access denied.', userId })

    return checkpoint.liveGuard
  }

  return sql`EXISTS(SELECT 1 FROM user u WHERE u.id=${userId} AND u.banned=0)`
})

const getReleaseEffect = (where: SQL | undefined, missingId: string) =>
  Effect.gen(function* () {
    const db = yield* Database

    const releaseRecords = yield* Effect.tryPromise({
      try: () => db.select().from(releasesTable).where(where).limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to fetch release: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'releases',
        }),
    })

    const release = releaseRecords[0]

    if (!release) {
      return yield* new NotFoundError({
        message: 'Release not found',
        resource: 'release',
        id: missingId,
      })
    }

    const { tags } = yield* Effect.tryPromise({
      try: () => projectEntityLabels(db, 'release', release),
      catch: (error) =>
        new DatabaseError({
          message: getErrorMessage(error),
          operation: 'select',
          table: 'labels',
        }),
    })

    const mdx = yield* MdxService

    const [compiledContent, richContent] = yield* Effect.all([
      release.content
        ? mdx.compile(release.content).pipe(Effect.orElseSucceed(() => ''))
        : Effect.succeed(''),
      mdx.render(release.content),
    ])

    return {
      ...release,
      tags,
      compiledContent,
      richContent,
    } satisfies SelectMdxCompiledRelease
  })

const getBySlugEffect = (slug: string, includeDrafts = false) =>
  Effect.gen(function* () {
    const db = yield* Database

    const where = includeDrafts
      ? eq(releasesTable.slug, slug)
      : and(
          eq(releasesTable.slug, slug),
          eq(releasesTable.draft, false),
          exists(
            db
              .select({ id: musicLabelsTable.id })
              .from(musicLabelsTable)
              .where(
                and(
                  eq(musicLabelsTable.id, releasesTable.labelId),
                  lte(musicLabelsTable.publishedAt, new Date()),
                ),
              ),
          ),
        )

    return yield* getReleaseEffect(where, slug)
  })

const createEffect = (
  data: InsertRelease & { releaseDate: Date },
  userId: string,
  userRole: string,
  media: MediaPublication,
) =>
  Effect.gen(function* () {
    yield* validateCanonicalContent(data.content)
    const db = yield* Database
    const publication = yield* media(data, { userId, userRole, credential: undefined })
    const { tags, ...releaseData } = publication.data

    const labelRecords = yield* Effect.tryPromise({
      try: () =>
        db.select().from(musicLabelsTable).where(eq(musicLabelsTable.id, data.labelId)).limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to fetch label: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'music_labels',
        }),
    })

    const label = labelRecords[0]

    if (!label) {
      return yield* new NotFoundError({
        message: 'Label not found',
        resource: 'label',
        id: data.labelId,
      })
    }

    yield* requireCreatorOrAdmin('label', label.id, userId, userRole)

    const insertedRecords = yield* Effect.tryPromise({
      try: () =>
        db
          .insert(releasesTable)
          .values({
            ...releaseData,
            releaseDate: data.releaseDate,
          })
          .returning(),
      catch: (error) => {
        const errorMessage = getErrorMessage(error)

        if (errorMessage.includes('unique constraint')) {
          return new ConflictError({
            message: 'Release with this slug already exists',
            resource: 'release',
          })
        }

        return new DatabaseError({
          message: `Failed to create release: ${errorMessage}`,
          operation: 'insert',
          table: 'releases',
        })
      },
    })

    const newRelease = insertedRecords[0]

    if (!newRelease) {
      return yield* new DatabaseError({
        message: 'Failed to create release',
        operation: 'insert',
        table: 'releases',
      })
    }

    if (tags !== undefined) {
      yield* Effect.tryPromise({
        try: () => replaceEntityLabels(db, 'release', newRelease.id, { tags }),
        catch: (error) =>
          new DatabaseError({
            message: getErrorMessage(error),
            operation: 'insert',
            table: 'labels',
          }),
      })
    }

    yield* publication.publish

    return yield* Effect.tryPromise({
      try: () => projectEntityLabels(db, 'release', newRelease),
      catch: (error) =>
        new DatabaseError({
          message: getErrorMessage(error),
          operation: 'select',
          table: 'labels',
        }),
    })
  })

const updateEffect = (
  slug: string,
  userId: string,
  userRole: string,
  data: Partial<InsertRelease> & { releaseDate?: Date },
  media: MediaPublication,
) =>
  Effect.gen(function* () {
    const db = yield* Database

    const existingRecords = yield* Effect.tryPromise({
      try: () => db.select().from(releasesTable).where(eq(releasesTable.slug, slug)).limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to check release existence: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'releases',
        }),
    })

    const existingRelease = existingRecords[0]

    if (!existingRelease) {
      return yield* new NotFoundError({
        message: 'Release not found',
        resource: 'release',
        id: slug,
      })
    }

    yield* requireCreatorOrAdmin('label', existingRelease.labelId, userId, userRole)
    yield* validateCanonicalContent(data.content)

    const publication = yield* media(
      data,
      { userId, userRole, credential: undefined },
      existingRelease,
    )

    const { tags, ...releaseData } = publication.data

    if (data.labelId && data.labelId !== existingRelease.labelId) {
      const destinationLabelId = data.labelId

      const destinationLabels = yield* Effect.tryPromise({
        try: () =>
          db
            .select()
            .from(musicLabelsTable)
            .where(eq(musicLabelsTable.id, destinationLabelId))
            .limit(1),
        catch: (error) =>
          new DatabaseError({
            message: `Failed to fetch destination label: ${getErrorMessage(error)}`,
            operation: 'select',
            table: 'music_labels',
          }),
      })

      const destinationLabel = destinationLabels[0]

      if (!destinationLabel) {
        return yield* new NotFoundError({
          message: 'Label not found',
          resource: 'label',
          id: data.labelId,
        })
      }

      yield* requireCreatorOrAdmin('label', destinationLabel.id, userId, userRole)
    }

    const liveGuard = yield* legacyLiveGuard(userId)

    const save = buildReleaseUpdate(
      db,
      existingRelease,
      userId,
      {
        ...releaseData,
        releaseDate: data.releaseDate ?? existingRelease.releaseDate,
      },
      {
        attemptId: crypto.randomUUID(),
        now: new Date(),
        allowAdmin: true,
        liveGuard,
        tags,
      },
    )

    const statements = [save.update.getSQL(), ...save.writes, assertBatch(sql`${save.authorized}`)]

    yield* Effect.tryPromise({
      try: () =>
        db.$client.batch(
          statements.map((statement) => prepareOperationStatement(db.$client, statement)),
        ),
      catch: (error) => {
        if (getErrorMessage(error).includes('integer overflow'))
          return new ConflictError({
            message: 'Release changed; reload before saving.',
            resource: 'release',
          })

        return new DatabaseError({
          message: `Failed to update release: ${getErrorMessage(error)}`,
          operation: 'update',
          table: 'releases',
        })
      },
    })

    const updatedRecords = yield* Effect.tryPromise({
      try: () =>
        db.select().from(releasesTable).where(eq(releasesTable.id, existingRelease.id)).limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to read updated release: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'releases',
        }),
    })

    const updatedRelease = updatedRecords[0]

    if (!updatedRelease) {
      return yield* new ConflictError({
        message: 'Release changed; reload before saving.',
        resource: 'release',
      })
    }

    yield* publication.publish

    const { tags: projectedTags } = yield* Effect.tryPromise({
      try: () => projectEntityLabels(db, 'release', updatedRelease),
      catch: (error) =>
        new DatabaseError({
          message: getErrorMessage(error),
          operation: 'select',
          table: 'labels',
        }),
    })

    const mdx = yield* MdxService

    const [compiledContent, richContent] = yield* Effect.all([
      updatedRelease.content
        ? mdx.compile(updatedRelease.content).pipe(Effect.orElseSucceed(() => ''))
        : Effect.succeed(''),
      mdx.render(updatedRelease.content),
    ])

    return {
      ...updatedRelease,
      tags: projectedTags,
      compiledContent,
      richContent,
    } satisfies SelectMdxCompiledRelease
  })

const deleteEffect = (slug: string, userId: string, userRole: string) =>
  Effect.gen(function* () {
    const db = yield* Database

    const existingRecords = yield* Effect.tryPromise({
      try: () => db.select().from(releasesTable).where(eq(releasesTable.slug, slug)).limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to check release existence: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'releases',
        }),
    })

    const existingRelease = existingRecords[0]

    if (!existingRelease) {
      return yield* new NotFoundError({
        message: 'Release not found',
        resource: 'release',
        id: slug,
      })
    }

    yield* requireCreatorOrAdmin('label', existingRelease.labelId, userId, userRole)

    const liveGuard = yield* legacyLiveGuard(userId)

    const save = buildReleaseUpdate(
      db,
      existingRelease,
      userId,
      {},
      {
        attemptId: crypto.randomUUID(),
        now: new Date(),
        allowAdmin: true,
        liveGuard,
      },
    )

    const statements = [
      save.update.getSQL(),
      assertBatch(sql`${save.authorized}`),
      db
        .delete(entityLabelsTable)
        .where(
          and(
            eq(entityLabelsTable.entityType, 'release'),
            eq(entityLabelsTable.entityId, existingRelease.id),
            save.authorized,
          ),
        )
        .getSQL(),
      db
        .delete(releasesTable)
        .where(and(eq(releasesTable.id, existingRelease.id), save.authorized))
        .getSQL(),
      assertBatch(
        sql`NOT EXISTS(SELECT 1 FROM releases WHERE id=${existingRelease.id}) AND ${liveGuard}`,
      ),
    ]

    yield* Effect.tryPromise({
      try: () =>
        db.$client.batch(
          statements.map((statement) => prepareOperationStatement(db.$client, statement)),
        ),
      catch: (error) => {
        if (getErrorMessage(error).includes('integer overflow'))
          return new ConflictError({
            message: 'Release changed; reload before saving.',
            resource: 'release',
          })

        return new DatabaseError({
          message: `Failed to delete release: ${getErrorMessage(error)}`,
          operation: 'delete',
          table: 'releases',
        })
      },
    })

    return undefined
  })

export const ReleaseServiceLayer = Layer.effect(
  ReleaseService,
  Effect.gen(function* () {
    const db = yield* Database
    const mdx = yield* MdxService
    const config = yield* ConfigService
    const store = yield* ObjectStoreClient
    const media = makeMediaPublication(config, store)
    const provideDb = Effect.provideService(Database, db)

    return {
      getBySlug: (slug) =>
        provideDb(getBySlugEffect(slug).pipe(Effect.provideService(MdxService, mdx))).pipe(
          Effect.withSpan('release.getBySlug', { attributes: { slug } }),
        ),
      getBySlugForEdit: (slug, userId, userRole) =>
        provideDb(
          Effect.gen(function* () {
            const release = yield* getBySlugEffect(slug, true)
            yield* requireCreatorOrAdmin('label', release.labelId, userId, userRole)

            return release
          }).pipe(Effect.provideService(MdxService, mdx)),
        ).pipe(Effect.withSpan('release.getBySlugForEdit', { attributes: { slug } })),
      create: (data, userId, userRole) =>
        provideDb(createEffect(data, userId, userRole, media)).pipe(
          Effect.withSpan('release.create'),
        ),
      update: (slug, userId, userRole, data) =>
        provideDb(
          updateEffect(slug, userId, userRole, data, media).pipe(
            Effect.provideService(MdxService, mdx),
          ),
        ).pipe(Effect.withSpan('release.update', { attributes: { slug } })),
      delete: (slug, userId, userRole) =>
        provideDb(deleteEffect(slug, userId, userRole)).pipe(
          Effect.withSpan('release.delete', { attributes: { slug } }),
        ),
      getByIdForEdit: (id, userId, userRole) =>
        provideDb(
          Effect.gen(function* () {
            const release = yield* getReleaseEffect(eq(releasesTable.id, id), id)
            yield* requireCreatorOrAdmin('label', release.labelId, userId, userRole)

            return release
          }).pipe(Effect.provideService(MdxService, mdx)),
        ).pipe(Effect.withSpan('release.getByIdForEdit', { attributes: { id } })),
      createOperation: (data, actorId, operation) =>
        provideDb(createReleaseOperation({ db, actorId, data, operation })).pipe(
          Effect.withSpan('release.createOperation'),
        ),
      updateMetadataOperation: (target, userId, patch, expectedRevision, operation) =>
        provideDb(
          updateReleaseMetadataOperation({
            db,
            config,
            store,
            media,
            target,
            userId,
            patch,
            expectedRevision,
            operation,
          }),
        ).pipe(
          Effect.withSpan('release.updateMetadataOperation', {
            attributes: { target: 'id' in target ? target.id : target.slug },
          }),
        ),
      publishOperation: (target, userId, expectedRevision, operation) =>
        provideDb(
          publishReleaseOperation({
            db,
            config,
            store,
            media,
            target,
            userId,
            expectedRevision,
            operation,
          }),
        ).pipe(
          Effect.withSpan('release.publishOperation', {
            attributes: { target: 'id' in target ? target.id : target.slug },
          }),
        ),
      unpublishOperation: (target, userId, expectedRevision, operation) =>
        provideDb(
          unpublishReleaseOperation({
            db,
            config,
            store,
            media,
            target,
            userId,
            expectedRevision,
            operation,
          }),
        ).pipe(
          Effect.withSpan('release.unpublishOperation', {
            attributes: { target: 'id' in target ? target.id : target.slug },
          }),
        ),
      replaceArtworkOperation: (target, userId, replacement, expectedRevision, operation) =>
        provideDb(
          replaceReleaseArtworkOperation({
            db,
            config,
            store,
            media,
            target,
            userId,
            replacement,
            expectedRevision,
            operation,
          }),
        ).pipe(
          Effect.withSpan('release.replaceArtworkOperation', {
            attributes: { target: 'id' in target ? target.id : target.slug },
          }),
        ),
      deleteOperation: (target, userId, expectedRevision, operation) =>
        provideDb(
          deleteReleaseOperation({
            db,
            target,
            userId,
            expectedRevision,
            operation,
          }),
        ).pipe(
          Effect.withSpan('release.deleteOperation', {
            attributes: { target: 'id' in target ? target.id : target.slug },
          }),
        ),
    }
  }),
)
