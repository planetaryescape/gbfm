import type { McpScope } from '@gbfm/core/editorial-mcp'
import { and, eq, sql } from 'drizzle-orm'
import { Clock, Context, Effect, Layer, Option, Result, Schema } from 'effect'

import { audioTable } from '@/db/audio.schema'
import { audioIdsForCreator } from '@/db/creator-membership'
import { Database } from '@/db/layer'
import { showCreators } from '@/db/show.schema'
import { validateCanonicalContent } from '@/lib/mdx'
import { ConfigService } from '@/services/config.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { PENDING_ASSET_EXPIRY_SECONDS, sanitizeKeySegment } from '@/services/upload-policy'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { EndpointIdentity, McpToolError } from '../contracts'
import { CreatorCommandResult } from '../creator/contracts'
import { checkCreatorResponse, creatorResultFits, requireCreatorWire } from '../creator/wire'
import { EditorialMcpConfig } from '../editorial'
import {
  McpOperationStore,
  type OperationLookupResult,
  type OperationOutcome,
} from '../operations/store'
import {
  CreateDraftMixInput,
  DraftMixResult,
  GetDraftMixInput,
  MixAudioReceipt,
  PrepareMixAudioInput,
  PreparedMixAudio,
} from './contracts'

const uploadTtlSeconds = 15 * 60

const writeScopes: ReadonlyArray<McpScope> = ['creator:write', 'assets:upload']

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Mix upload unavailable. Retry identical input.',
  })

const invalid = () =>
  new McpToolError({
    code: 'invalid_input',
    message: 'Invalid mix input or incomplete audio upload.',
  })

const denied = () =>
  new McpToolError({ code: 'access_denied', message: 'Mix upload access denied.' })

const Access = Schema.Struct({
  ownerId: Schema.String,
  targetId: Schema.optionalKey(Schema.String),
})

const make = Effect.gen(function* () {
  const db = yield* Database
  const authorization = yield* McpAuthorization
  const operations = yield* McpOperationStore
  const storage = yield* ObjectStoreClient
  const config = yield* ConfigService

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(
    yield* EditorialMcpConfig,
  ).pipe(Effect.mapError(unavailable))

  const access = Effect.fn('MixUpload.access')(function* (scopes: ReadonlyArray<McpScope>) {
    const actor = yield* authorization.requireScopes(scopes).pipe(Effect.mapError(denied))
    const authorityOption = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authorityOption)) return yield* denied()
    const authority = authorityOption.value
    const initial = yield* authority.checkpoint(scopes)

    if (initial.actorId !== actor.userId) return yield* denied()
    const run = Effect.runPromiseWith(yield* Effect.context())
    let checkpoint = initial

    const authorize = async (outcome?: OperationOutcome) => {
      const checked = await run(Effect.result(authority.checkpoint(scopes)))

      if (Result.isFailure(checked)) {
        if (checked.failure.code === 'access_denied') return false
        throw checked.failure
      }

      checkpoint = checked.success

      if (
        checkpoint.actorId !== initial.actorId ||
        checkpoint.clientId !== initial.clientId ||
        checkpoint.resource !== initial.resource
      )
        return false

      if (!outcome) return true

      if (!Schema.is(Access)(outcome.access) || outcome.access.ownerId !== actor.userId)
        return false

      if (!outcome.access.targetId) return true

      const rows = await db
        .select({ id: audioTable.id })
        .from(audioTable)
        .where(
          and(
            eq(audioTable.id, outcome.access.targetId),
            eq(audioTable.type, 'mix'),
            eq(audioTable.draft, true),
            audioIdsForCreator(db, actor.userId),
          ),
        )
        .limit(1)

      return rows.length === 1
    }

    return {
      actor,
      authorize,
      guard: () => checkpoint.liveGuard,
      key: (operation: string, requestId: string) => ({
        actorId: initial.actorId,
        clientId: initial.clientId,
        resource: initial.resource,
        operation,
        requestId,
      }),
    }
  })

  const prepare = Effect.fn('MixUpload.prepare')(function* (raw: typeof PrepareMixAudioInput.Type) {
    const input = yield* Schema.decodeUnknownEffect(PrepareMixAudioInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const authorized = yield* access(writeScopes)
    const now = yield* Clock.currentTimeMillis

    const result = yield* Effect.tryPromise({
      try: () =>
        operations.execute({
          key: authorized.key('prepare_mix_audio_upload', input.requestId),
          normalizedInput: input,
          now,
          authorize: authorized.authorize,
          build: (ctx) => {
            const assetId = crypto.randomUUID()
            const key = `private/${sanitizeKeySegment(authorized.actor.userId)}/audio/${assetId}/${sanitizeKeySegment(input.fileName)}`

            const receipt = {
              assetId,
              key,
              bucket: config.buckets.userContent,
              fileSize: input.fileSize,
              expiresAt: now + uploadTtlSeconds * 1000,
            }

            return {
              statements: [
                ctx.prepare(sql`INSERT INTO upload_assets
                  (id,user_id,key,bucket,asset_type,status,expected_size,created_at,updated_at,expires_at)
                  SELECT ${assetId},${authorized.actor.userId},${key},${receipt.bucket},
                    'audio','pending',${input.fileSize},${now},${now},
                    ${now + PENDING_ASSET_EXPIRY_SECONDS * 1000}
                  WHERE ${ctx.fence} AND ${authorized.guard()}`),
              ],
              assertApplied: sql`${ctx.fence} AND ${authorized.guard()} AND EXISTS
                (SELECT 1 FROM upload_assets WHERE id=${assetId} AND user_id=${authorized.actor.userId})`,
              outcome: {
                result: receipt,
                revision: null,
                access: { ownerId: authorized.actor.userId },
              },
            }
          },
        }),
      catch: unavailable,
    })

    if (result.status !== 'applied' && result.status !== 'replayed')
      return yield* new McpToolError({
        code: result.status,
        message: 'Audio preparation not applied.',
      })

    const receipt = yield* Schema.decodeUnknownEffect(MixAudioReceipt)(result.outcome.result).pipe(
      Effect.mapError(unavailable),
    )

    const remaining = Math.floor((receipt.expiresAt - (yield* Clock.currentTimeMillis)) / 1000)

    if (remaining <= 0)
      return yield* new McpToolError({
        code: 'expired',
        message: 'Prepare a new upload requestId.',
      })

    const uploadUrl = yield* Effect.tryPromise({
      try: () =>
        storage.presignPutObject({
          bucketName: receipt.bucket,
          key: receipt.key,
          contentType: input.contentType,
          expiresInSeconds: remaining,
          integrity: {
            contentMd5: input.contentMd5,
            fileSize: input.fileSize,
            receipt: receipt.assetId,
          },
        }),
      catch: unavailable,
    })

    return yield* Schema.decodeUnknownEffect(PreparedMixAudio)({
      endpoint,
      upload: {
        ...receipt,
        requestId: input.requestId,
        uploadUrl,
        headers: {
          'content-type': input.contentType,
          'content-length': String(input.fileSize),
          'content-md5': input.contentMd5,
          'if-none-match': '*',
          'x-amz-meta-artwork-receipt': receipt.assetId,
        },
      },
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))
  })

  const create = Effect.fn('MixUpload.createDraft')(function* (
    raw: typeof CreateDraftMixInput.Type,
  ) {
    const wire = yield* requireCreatorWire

    const input = yield* Schema.decodeUnknownEffect(CreateDraftMixInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    if (new TextEncoder().encode(JSON.stringify(input)).byteLength > 256 * 1024)
      return yield* invalid()
    yield* validateCanonicalContent(input.content).pipe(Effect.mapError(invalid))
    const authorized = yield* access(writeScopes)
    const now = yield* Clock.currentTimeMillis

    const result = yield* Effect.tryPromise({
      try: () =>
        operations.execute({
          key: authorized.key('create_draft_mix', input.requestId),
          normalizedInput: input,
          now,
          authorize: authorized.authorize,
          prepare: async () => {
            const upload = parseUploadReceipt(
              await operations.lookup({
                key: authorized.key('prepare_mix_audio_upload', input.upload.requestId),
                normalizedInput: input.upload,
                now,
                authorize: authorized.authorize,
              }),
            )

            if (upload.status !== 'ready') return upload

            if (input.showId !== undefined) {
              const membership = await db
                .select({ id: showCreators.showId })
                .from(showCreators)
                .where(
                  and(
                    eq(showCreators.showId, input.showId),
                    eq(showCreators.creatorId, authorized.actor.userId),
                  ),
                )
                .limit(1)

              if (membership.length !== 1) return { status: 'not_found' }
            }

            const receipt = upload.receipt
            const object = await storage.headObject(receipt.bucket, receipt.key)

            if (
              !object ||
              object.size !== receipt.fileSize ||
              object.metadata['artwork-receipt'] !== receipt.assetId
            )
              return { status: 'invalid_input' }
            const id = crypto.randomUUID()
            const next = { kind: 'mix', targetId: id, revision: 0, state: 'unpublished' }

            if (!creatorResultFits(wire, endpoint, next)) return { status: 'invalid_input' }

            return {
              status: 'ready',
              build: (ctx) => {
                const guard = sql`${ctx.fence} AND ${authorized.guard()}`

                const showGuard =
                  input.showId === undefined
                    ? sql`1`
                    : sql`EXISTS(SELECT 1 FROM show_creators WHERE showId=${input.showId}
                      AND creatorId=${authorized.actor.userId})`

                const won = sql`EXISTS(SELECT 1 FROM audio WHERE id=${id} AND last_operation_id=${ctx.attemptId})`

                return {
                  statements: [
                    ctx.prepare(sql`INSERT INTO audio
                      (id,title,slug,description,content,type,url,draft,createdAt,updatedAt,revision,last_operation_id,showId,episodeNumber)
                      SELECT ${id},${input.title},${`mix-${id}`},${input.description ?? null},${input.content},
                        'mix',${`${config.urls.bucketRouter}/user-content/${receipt.key}`},1,${now},${now},0,${ctx.attemptId},
                        ${input.showId ?? null},${input.episodeNumber ?? null}
                      WHERE ${guard} AND ${showGuard} AND EXISTS(SELECT 1 FROM upload_assets
                        WHERE id=${receipt.assetId} AND user_id=${authorized.actor.userId}
                          AND key=${receipt.key} AND bucket=${receipt.bucket} AND status='pending')`),
                    ctx.prepare(sql`INSERT INTO audio_creators (audioId,creatorId)
                      SELECT ${id},${authorized.actor.userId} WHERE ${guard} AND ${won}`),
                    ctx.prepare(sql`UPDATE upload_assets SET status='attached',attached_to_table='audio',
                      attached_to_id=${id},updated_at=${now} WHERE id=${receipt.assetId} AND ${guard} AND ${won}`),
                  ],
                  assertApplied: sql`${guard} AND ${won}`,
                  outcome: {
                    result: next,
                    revision: 0,
                    access: { targetId: id, ownerId: authorized.actor.userId },
                  },
                }
              },
            }
          },
        }),
      catch: unavailable,
    })

    if (result.status !== 'applied' && result.status !== 'replayed')
      return yield* new McpToolError({
        code: result.status,
        message: 'Draft mix creation not applied.',
      })

    return yield* Schema.decodeUnknownEffect(CreatorCommandResult)({
      endpoint,
      status: 'applied',
      replayed: result.status === 'replayed',
      target: result.outcome.result,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(checkCreatorResponse))
  })

  const get = Effect.fn('MixUpload.getDraft')(function* (raw: typeof GetDraftMixInput.Type) {
    const input = yield* Schema.decodeUnknownEffect(GetDraftMixInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const authorized = yield* access(['creator:read'])

    const [row] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: audioTable.id,
            slug: audioTable.slug,
            title: audioTable.title,
            description: audioTable.description,
            content: audioTable.content,
            url: audioTable.url,
            draft: audioTable.draft,
            revision: audioTable.revision,
            showId: audioTable.showId,
            episodeNumber: audioTable.episodeNumber,
          })
          .from(audioTable)
          .where(
            and(
              eq(audioTable.id, input.mixId),
              eq(audioTable.type, 'mix'),
              eq(audioTable.draft, true),
              audioIdsForCreator(db, authorized.actor.userId),
              authorized.guard(),
            ),
          )
          .limit(1),
      catch: unavailable,
    })

    if (!row) return yield* new McpToolError({ code: 'not_found', message: 'Draft mix not found.' })

    return yield* Schema.decodeUnknownEffect(DraftMixResult)({ endpoint, mix: row }).pipe(
      Effect.mapError(unavailable),
      Effect.flatMap(checkCreatorResponse),
    )
  })

  return { prepare, create, get }
})

const parseUploadReceipt = (result: OperationLookupResult) => {
  if (result.status === 'miss') return { status: 'not_found' as const }

  if (result.status === 'unavailable') return { status: 'unavailable' as const }

  if (result.status !== 'replayed') return { status: 'invalid_input' as const }
  const receipt = Schema.decodeUnknownResult(MixAudioReceipt)(result.outcome.result)

  if (Result.isFailure(receipt)) return { status: 'unavailable' as const }

  return { status: 'ready' as const, receipt: receipt.success }
}

export class MixUploadService extends Context.Service<
  MixUploadService,
  Effect.Success<typeof make>
>()('gbfm/mcp/MixUpload') {}

export const MixUploadServiceLayer = Layer.effect(MixUploadService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
