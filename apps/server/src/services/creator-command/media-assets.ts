import { and, eq, exists, isNull, or, sql, type SQL } from 'drizzle-orm'
import { Effect, Result, Schema } from 'effect'

import type { DatabaseClient } from '@/db/layer'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { S3Error, getErrorMessage } from '@/errors'
import type {
  JsonValue,
  McpOperationStore,
  OperationKey,
  OperationOutcome,
  OperationLookupResult,
} from '@/mcp/operations/store'
import type { ConfigService } from '@/services/config.service'
import type { ObjectStoreClient } from '@/services/storage/object-store-client'
import { MAX_AUDIO_SIZE } from '@/services/upload-policy'

export const StagedUploadReceipt = Schema.Struct({
  assetId: Schema.NonEmptyString,
  key: Schema.NonEmptyString,
  bucket: Schema.NonEmptyString,
  fileSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_AUDIO_SIZE })),
  expiresAt: Schema.Number,
})

export type StagedUploadReceipt = typeof StagedUploadReceipt.Type

export interface CreatorUploadAsset {
  readonly assetId: string
  readonly key: string
  readonly bucket: string
  readonly expectedSize: number
  readonly assetType: 'image' | 'audio'
}

export const creatorUploadUrl = (config: Pick<ConfigService, 'urls'>, key: string) =>
  `${config.urls.bucketRouter}/user-content/${key}`

const uploadAssetCondition = (options: {
  readonly ownerId: string
  readonly targetTable: 'audio' | 'shows'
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
        eq(uploadAssetsTable.attachedToTable, options.targetTable),
        eq(uploadAssetsTable.attachedToId, options.targetId),
      ),
    ),
  )

export const pendingCreatorUploadAssetGuard = (
  db: DatabaseClient,
  options: {
    readonly ownerId: string
    readonly targetTable: 'audio' | 'shows'
    readonly targetId: string
    readonly asset: CreatorUploadAsset
    readonly now: number
  },
): SQL =>
  exists(
    db
      .select({ id: uploadAssetsTable.id })
      .from(uploadAssetsTable)
      .where(uploadAssetCondition(options)),
  )

export const validateCreatorUploadAssets = Effect.fn('CreatorMedia.validateUploadAssets')(
  function* (
    db: DatabaseClient,
    options: {
      readonly ownerId: string
      readonly targetTable: 'audio' | 'shows'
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
            .where(uploadAssetCondition({ ...options, asset }))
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

export const verifyCreatorUploadObject = Effect.fn('CreatorMedia.verifyUploadObject')(function* (
  store: ObjectStoreClient,
  asset: Pick<CreatorUploadAsset, 'assetId' | 'bucket' | 'key' | 'expectedSize'>,
) {
  const object = yield* Effect.tryPromise({
    try: () => store.headObject(asset.bucket, asset.key),
    catch: (cause) =>
      new S3Error({
        message: `Could not inspect uploaded asset: ${getErrorMessage(cause)}`,
        operation: 'inspect upload',
      }),
  })

  return (
    object !== null &&
    object.size === asset.expectedSize &&
    object.metadata['artwork-receipt'] === asset.assetId
  )
})

export const pendingUploadAssetInsert = (options: {
  readonly assetId: string
  readonly ownerId: string
  readonly key: string
  readonly bucket: string
  readonly assetType: 'image' | 'audio'
  readonly expectedSize: number
  readonly now: number
  readonly expiresAt: number
  readonly fence: SQL
  readonly liveGuard: SQL
}): SQL =>
  sql`INSERT INTO upload_assets
    (id,user_id,key,bucket,asset_type,status,expected_size,created_at,updated_at,expires_at)
    SELECT ${options.assetId},${options.ownerId},${options.key},${options.bucket},
      ${options.assetType},'pending',${options.expectedSize},${options.now},${options.now},
      ${options.expiresAt}
    WHERE ${options.fence} AND ${options.liveGuard}`

export const pendingUploadAssetApplied = (options: {
  readonly assetId: string
  readonly ownerId: string
  readonly fence: SQL
  readonly liveGuard: SQL
}): SQL =>
  sql`${options.fence} AND ${options.liveGuard} AND EXISTS
    (SELECT 1 FROM upload_assets WHERE id=${options.assetId} AND user_id=${options.ownerId})`

export type ResolvedStagedUpload =
  | { readonly status: 'ready'; readonly receipt: StagedUploadReceipt }
  | { readonly status: 'not_found' | 'invalid_input' | 'unavailable' }

export const resolveStagedUpload = async (options: {
  readonly operations: McpOperationStore['Service']
  readonly store: ObjectStoreClient
  readonly key: OperationKey
  readonly normalizedInput: JsonValue
  readonly now: number
  readonly authorize: (outcome?: OperationOutcome) => Promise<boolean>
}): Promise<ResolvedStagedUpload> => {
  let result: OperationLookupResult

  try {
    result = await options.operations.lookup({
      key: options.key,
      normalizedInput: options.normalizedInput,
      now: options.now,
      authorize: options.authorize,
    })
  } catch {
    return { status: 'unavailable' }
  }

  if (result.status === 'miss') return { status: 'not_found' }

  if (result.status === 'unavailable') return { status: 'unavailable' }

  if (result.status !== 'replayed') return { status: 'invalid_input' }

  const decoded = Schema.decodeUnknownResult(StagedUploadReceipt)(result.outcome.result)

  if (Result.isFailure(decoded)) return { status: 'unavailable' }

  const receipt = decoded.success

  try {
    const object = await options.store.headObject(receipt.bucket, receipt.key)

    if (
      !object ||
      object.size !== receipt.fileSize ||
      object.metadata['artwork-receipt'] !== receipt.assetId
    )
      return { status: 'invalid_input' }
  } catch {
    return { status: 'unavailable' }
  }

  return { status: 'ready', receipt }
}
