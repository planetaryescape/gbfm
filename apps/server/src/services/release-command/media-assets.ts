import { and, eq, exists, isNull, or, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'

import type { DatabaseClient } from '@/db/layer'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { S3Error, getErrorMessage } from '@/errors'
import type { CreatorUploadAsset } from '@/services/creator-command/media-assets'

const releaseUploadAssetCondition = (options: {
  readonly ownerId: string
  readonly targetId: string
  readonly asset: CreatorUploadAsset
  readonly now: number
}) =>
  and(
    eq(uploadAssetsTable.id, options.asset.assetId),
    eq(uploadAssetsTable.userId, options.ownerId),
    eq(uploadAssetsTable.key, options.asset.key),
    eq(uploadAssetsTable.bucket, options.asset.bucket),
    eq(uploadAssetsTable.assetType, options.asset.assetType),
    eq(uploadAssetsTable.expectedSize, options.asset.expectedSize),
    sql`${uploadAssetsTable.expiresAt} > ${options.now}`,
    or(
      and(
        eq(uploadAssetsTable.status, 'pending'),
        isNull(uploadAssetsTable.attachedToTable),
        isNull(uploadAssetsTable.attachedToId),
      ),
      and(
        eq(uploadAssetsTable.status, 'attached'),
        eq(uploadAssetsTable.attachedToTable, 'releases'),
        eq(uploadAssetsTable.attachedToId, options.targetId),
      ),
    ),
  )

export const pendingReleaseUploadAssetGuard = (
  db: DatabaseClient,
  options: {
    readonly ownerId: string
    readonly targetId: string
    readonly asset: CreatorUploadAsset
    readonly now: number
  },
): SQL =>
  exists(
    db
      .select({ id: uploadAssetsTable.id })
      .from(uploadAssetsTable)
      .where(releaseUploadAssetCondition(options)),
  )

export const validateReleaseUploadAssets = Effect.fn('ReleaseMedia.validateUploadAssets')(
  function* (
    db: DatabaseClient,
    options: {
      readonly ownerId: string
      readonly targetId: string
      readonly assets: ReadonlyArray<CreatorUploadAsset>
      readonly now: number
    },
  ) {
    for (const asset of options.assets) {
      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ id: uploadAssetsTable.id })
            .from(uploadAssetsTable)
            .where(releaseUploadAssetCondition({ ...options, asset }))
            .limit(1),
        catch: (cause) =>
          new S3Error({
            message: `Could not validate uploaded asset: ${getErrorMessage(cause)}`,
            operation: 'validate upload',
          }),
      })

      if (rows.length !== 1) return false
    }

    return true
  },
)
