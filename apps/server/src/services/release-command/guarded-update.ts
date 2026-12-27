import { and, eq, exists, isNull, sql, type SQL } from 'drizzle-orm'

import { user } from '@/db/auth.schema'
import type { DatabaseClient } from '@/db/layer'
import { musicLabelCreatorsTable, musicLabelsTable } from '@/db/music-entity.schema'
import { releasesTable, type InsertRelease } from '@/db/release.schema'
import { entityLabelsTable, labelsTable } from '@/db/tags.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { canonicalContentTags } from '@/lib/content-tags'
import type { CreatorUploadAsset } from '@/services/creator-command/media-assets'

import { pendingReleaseUploadAssetGuard } from './media-assets'

export const releaseLabelAccessGuard = (
  db: DatabaseClient,
  actorId: string,
  labelId: string,
): SQL => {
  const membership = exists(
    db
      .select({ labelId: musicLabelCreatorsTable.labelId })
      .from(musicLabelCreatorsTable)
      .where(
        and(
          eq(musicLabelCreatorsTable.labelId, labelId),
          eq(musicLabelCreatorsTable.creatorId, actorId),
        ),
      ),
  )

  const admin = exists(
    db
      .select({ id: user.id })
      .from(user)
      .where(and(eq(user.id, actorId), eq(user.role, 'admin'))),
  )

  return sql`(${membership} OR ${admin})`
}

export const releaseLabelExistsGuard = (db: DatabaseClient, labelId: string): SQL =>
  exists(
    db
      .select({ id: musicLabelsTable.id })
      .from(musicLabelsTable)
      .where(eq(musicLabelsTable.id, labelId)),
  )

export const buildReleaseUpdate = (
  db: DatabaseClient,
  previous: {
    readonly id: string
    readonly slug: string
    readonly revision: number
    readonly draft: boolean
    readonly labelId: string
  },
  actorId: string,
  data: Partial<InsertRelease>,
  options: {
    readonly attemptId: string
    readonly now: Date
    readonly guard?: SQL | undefined
    readonly liveGuard: SQL
    readonly allowAdmin?: boolean
    readonly tags?: ReadonlyArray<string> | undefined
    readonly uploadAssets?: ReadonlyArray<CreatorUploadAsset> | undefined
  },
) => {
  const table = releasesTable

  const ownership = options.allowAdmin
    ? releaseLabelAccessGuard(db, actorId, previous.labelId)
    : exists(
        db
          .select({ labelId: musicLabelCreatorsTable.labelId })
          .from(musicLabelCreatorsTable)
          .where(
            and(
              eq(musicLabelCreatorsTable.labelId, previous.labelId),
              eq(musicLabelCreatorsTable.creatorId, actorId),
            ),
          ),
      )

  const destinationOwnership =
    data.labelId !== undefined && data.labelId !== previous.labelId
      ? releaseLabelAccessGuard(db, actorId, data.labelId)
      : undefined

  const destinationSlug =
    data.slug !== undefined && data.slug !== previous.slug
      ? sql`NOT EXISTS (SELECT 1 FROM releases WHERE slug=${data.slug} AND id<>${previous.id})`
      : undefined

  const predicate = and(
    eq(table.id, previous.id),
    eq(table.revision, previous.revision),
    sql`${table.revision} < ${Number.MAX_SAFE_INTEGER}`,
    eq(table.draft, previous.draft),
    eq(table.labelId, previous.labelId),
    ownership,
    destinationOwnership,
    destinationSlug,
    options.guard,
    options.liveGuard,
    ...(options.uploadAssets?.map((asset) =>
      pendingReleaseUploadAssetGuard(db, {
        ownerId: actorId,
        targetId: previous.id,
        asset,
        now: options.now.getTime(),
      }),
    ) ?? []),
  )

  const winner = exists(
    db
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.id, previous.id), eq(table.lastOperationId, options.attemptId))),
  )

  const authorized = and(winner, options.liveGuard)

  const values = {
    ...data,
    updatedAt: options.now,
    revision: sql`${table.revision} + 1`,
    lastOperationId: options.attemptId,
  }

  const update = db.update(releasesTable).set(values).where(predicate).returning()
  const writes: Array<SQL> = []

  if (options.tags !== undefined) {
    writes.push(
      db
        .delete(entityLabelsTable)
        .where(
          and(
            eq(entityLabelsTable.entityType, 'release'),
            eq(entityLabelsTable.entityId, previous.id),
            authorized,
          ),
        )
        .getSQL(),
    )

    for (const [position, name] of canonicalContentTags(options.tags).entries()) {
      writes.push(
        db
          .insert(labelsTable)
          .select(
            db
              .select({
                id: sql<string>`${crypto.randomUUID()}`.as('id'),
                kind: sql<'tag'>`'tag'`.as('kind'),
                name: sql<string>`${name}`.as('name'),
              })
              .from(sql`(SELECT 1)`)
              .where(authorized),
          )
          .onConflictDoNothing()
          .getSQL(),
      )
      writes.push(
        db
          .insert(entityLabelsTable)
          .select(
            db
              .select({
                entityType: sql<'release'>`'release'`.as('entity_type'),
                entityId: sql<string>`${previous.id}`.as('entity_id'),
                position: sql<number>`${position}`.as('position'),
                labelId: labelsTable.id,
              })
              .from(labelsTable)
              .where(and(eq(labelsTable.kind, 'tag'), eq(labelsTable.name, name), authorized)),
          )
          .getSQL(),
      )
    }
  }

  for (const asset of options.uploadAssets ?? []) {
    writes.push(
      db
        .update(uploadAssetsTable)
        .set({
          status: 'attached',
          attachedToTable: 'releases',
          attachedToId: previous.id,
          updatedAt: options.now,
        })
        .where(
          and(
            eq(uploadAssetsTable.id, asset.assetId),
            eq(uploadAssetsTable.userId, actorId),
            eq(uploadAssetsTable.key, asset.key),
            eq(uploadAssetsTable.bucket, asset.bucket),
            eq(uploadAssetsTable.assetType, asset.assetType),
            eq(uploadAssetsTable.expectedSize, asset.expectedSize),
            eq(uploadAssetsTable.status, 'pending'),
            isNull(uploadAssetsTable.attachedToTable),
            isNull(uploadAssetsTable.attachedToId),
            authorized,
          ),
        )
        .getSQL(),
    )
  }

  return { update, writes, winner, authorized }
}
