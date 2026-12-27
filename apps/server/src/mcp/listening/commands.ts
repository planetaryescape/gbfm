import type { McpScope } from '@gbfm/core/editorial-mcp'
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { Clock, Context, Effect, Layer, Match, Option, Result, Schema } from 'effect'

import { Database } from '@/db/layer'
import {
  listeningCollectionsTable as collections,
  listeningMembershipsTable as memberships,
  savedMixesTable as mixes,
} from '@/db/listening.schema'
import { parseListeningSource } from '@/services/listening-import'
import {
  collectionAttemptWinner,
  collectionDeleteClaimQuery,
  collectionDeleteQuery,
  insertCollectionQuery,
  markSavedMixQuery,
  maximumRevision,
  membershipClaimQuery,
  membershipMutationQuery,
  mixAttemptWinner,
  mixDeleteClaimQuery,
  mixDeleteFanoutQuery,
  mixDeleteQuery,
  type CollectionUpdateValues,
  type MixUpdateValues,
  updateCollectionQuery,
  updateMixQuery,
} from '@/services/listening-statements'

import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'
import {
  McpOperationStore,
  type AtomicOperationPlan,
  type JsonValue,
  type OperationContext,
  type OperationOutcome,
} from '../operations/store'
import {
  CollectionCommandResult,
  CollectionDeletedResult,
  type CreateCollectionInput,
  type DeleteCollectionInput,
  type DeleteSavedMixInput,
  SavedMixCommandResult,
  SavedMixDeletedResult,
  SavedMixesCommandResult,
  type SaveMixInput,
  SaveMixesInput,
  type SetCollectionMembershipInput,
  type SetCollectionPublishedInput,
  type SetListeningPublishedInput,
  type SetListeningStatusInput,
  type UpdateCollectionInput,
  type UpdateListeningNotesInput,
  type UpdateListeningTitleInput,
} from './contracts'

const readWriteScopes: ReadonlyArray<McpScope> = ['listening:read', 'listening:write']

const publishScopes: ReadonlyArray<McpScope> = [
  'listening:read',
  'listening:write',
  'listening:publish',
]

const deleteScopes: ReadonlyArray<McpScope> = [
  'listening:read',
  'listening:write',
  'listening:delete',
]

const scopesFor = (operation: string): ReadonlyArray<McpScope> => {
  if (operation === 'set_listening_published' || operation === 'set_collection_published')
    return publishScopes

  if (operation === 'delete_saved_mix' || operation === 'delete_collection') return deleteScopes

  return readWriteScopes
}

const Access = Schema.Struct({
  mixId: Schema.optionalKey(Schema.NonEmptyString),
  collectionId: Schema.optionalKey(Schema.NonEmptyString),
  privateOnly: Schema.optionalKey(Schema.Boolean),
  deleted: Schema.optionalKey(Schema.Literals(['mix', 'collection'])),
}).check(
  Schema.makeFilter(
    (value) =>
      (value.mixId !== undefined || value.collectionId !== undefined) &&
      (value.deleted !== 'mix' || value.mixId !== undefined) &&
      (value.deleted !== 'collection' || value.collectionId !== undefined),
  ),
)

type Preparation =
  | { readonly status: 'ready' }
  | { readonly status: 'conflict' | 'not_found' | 'invalid_input' | 'unavailable' }

const SavedMixesAccess = Schema.Struct({
  batch: Schema.Literal('save_mixes'),
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
})

const failure = (code: typeof McpToolError.Type.code) =>
  new McpToolError({
    code,
    message: Match.value(code).pipe(
      Match.when('conflict', () => 'Listening state changed; read it again before editing.'),
      Match.when('not_found', () => 'Listening item not found.'),
      Match.when('access_denied', () => 'MCP access denied.'),
      Match.when('expired', () => 'This request has expired and cannot be applied again.'),
      Match.when('invalid_input', () => 'Invalid listening command.'),
      Match.orElse(() => 'Listening command unavailable.'),
    ),
  })

const makeCommands = Effect.gen(function* () {
  const db = yield* Database
  const operations = yield* McpOperationStore

  const checkpoint = Effect.fn('ListeningMcp.checkpoint')(function* (operation: string) {
    const authority = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authority)) return yield* failure('access_denied')

    return yield* authority.value.checkpoint(scopesFor(operation))
  })

  const prepareMix = Effect.fn('ListeningMcp.prepareMix')(function* (
    actorId: string,
    mixId: string,
    revision: number,
  ) {
    const result = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          db
            .select({ revision: mixes.revision })
            .from(mixes)
            .where(and(eq(mixes.id, mixId), eq(mixes.userId, actorId)))
            .limit(1),
        catch: () => failure('unavailable'),
      }),
    )

    if (Result.isFailure(result)) return { status: 'unavailable' } satisfies Preparation

    const [row] = result.success

    if (!row) return { status: 'not_found' } satisfies Preparation

    if (row.revision !== revision || revision >= maximumRevision)
      return { status: 'conflict' } satisfies Preparation

    return { status: 'ready' } satisfies Preparation
  })

  const prepareCollection = Effect.fn('ListeningMcp.prepareCollection')(function* (
    actorId: string,
    collectionId: string,
    revision: number,
    allowMaximum = false,
  ) {
    const result = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          db
            .select({ revision: collections.revision })
            .from(collections)
            .where(and(eq(collections.id, collectionId), eq(collections.userId, actorId)))
            .limit(1),
        catch: () => failure('unavailable'),
      }),
    )

    if (Result.isFailure(result)) return { status: 'unavailable' } satisfies Preparation

    const [row] = result.success

    if (!row) return { status: 'not_found' } satisfies Preparation

    if (row.revision !== revision || (!allowMaximum && revision >= maximumRevision))
      return { status: 'conflict' } satisfies Preparation

    return { status: 'ready' } satisfies Preparation
  })

  const prepareMixDelete = Effect.fn('ListeningMcp.prepareMixDelete')(function* (
    actorId: string,
    mixId: string,
    revision: number,
  ) {
    const result = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          db
            .select({ revision: mixes.revision })
            .from(mixes)
            .where(and(eq(mixes.id, mixId), eq(mixes.userId, actorId)))
            .limit(1),
        catch: () => failure('unavailable'),
      }),
    )

    if (Result.isFailure(result)) return { status: 'unavailable' } satisfies Preparation

    const [row] = result.success

    if (!row) return { status: 'not_found' } satisfies Preparation

    if (row.revision !== revision) return { status: 'conflict' } satisfies Preparation

    const overflow = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          db
            .select({ id: collections.id })
            .from(memberships)
            .innerJoin(collections, eq(collections.id, memberships.collectionId))
            .where(and(eq(memberships.mixId, mixId), eq(collections.revision, maximumRevision)))
            .limit(1),
        catch: () => failure('unavailable'),
      }),
    )

    if (Result.isFailure(overflow)) return { status: 'unavailable' } satisfies Preparation

    return overflow.success.length > 0
      ? ({ status: 'conflict' } satisfies Preparation)
      : ({ status: 'ready' } satisfies Preparation)
  })

  const prepareMembership = Effect.fn('ListeningMcp.prepareMembership')(function* (
    actorId: string,
    collectionId: string,
    mixId: string,
    revision: number,
  ) {
    const collectionResult = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          db
            .select({ revision: collections.revision })
            .from(collections)
            .where(and(eq(collections.id, collectionId), eq(collections.userId, actorId)))
            .limit(1),
        catch: () => failure('unavailable'),
      }),
    )

    if (Result.isFailure(collectionResult)) return { status: 'unavailable' } satisfies Preparation

    const [collection] = collectionResult.success

    if (!collection) return { status: 'not_found' } satisfies Preparation

    if (collection.revision !== revision || revision >= maximumRevision)
      return { status: 'conflict' } satisfies Preparation

    const mixResult = yield* Effect.result(
      Effect.tryPromise({
        try: () =>
          db
            .select({ id: mixes.id })
            .from(mixes)
            .where(and(eq(mixes.id, mixId), eq(mixes.userId, actorId)))
            .limit(1),
        catch: () => failure('unavailable'),
      }),
    )

    if (Result.isFailure(mixResult)) return { status: 'unavailable' } satisfies Preparation

    if (mixResult.success.length === 0) return { status: 'not_found' } satisfies Preparation

    return { status: 'ready' } satisfies Preparation
  })

  const execute = Effect.fn('ListeningMcp.execute')(function* (
    operation: string,
    requestId: string,
    normalizedInput: JsonValue,
    build: (context: OperationContext, actorId: string) => AtomicOperationPlan,
    prepare?: (actorId: string) => Effect.Effect<Preparation>,
    accessCheck?: (access: JsonValue, liveGuard: SQL) => Effect.Effect<boolean, McpToolError>,
  ) {
    const actor = yield* checkpoint(operation)
    const now = yield* Clock.currentTimeMillis
    const runPromise = Effect.runPromiseWith(yield* Effect.context())

    const wrappedBuild = (context: OperationContext) => {
      const fence = sql`(${context.fence}) AND (${actor.liveGuard})`
      const plan = build({ ...context, fence }, actor.actorId)

      return { ...plan, assertApplied: sql`(${plan.assertApplied}) AND (${fence})` }
    }

    const response = yield* Effect.tryPromise({
      try: () => {
        const authorize = (outcome?: OperationOutcome) =>
          runPromise(
            Effect.gen(function* () {
              const current = yield* checkpoint(operation)

              if (
                current.actorId !== actor.actorId ||
                current.clientId !== actor.clientId ||
                current.resource !== actor.resource
              )
                return false

              if (!outcome) return true

              if (accessCheck) return yield* accessCheck(outcome.access, current.liveGuard)

              const decoded = yield* Effect.result(
                Schema.decodeUnknownEffect(Access)(outcome.access),
              )

              if (Result.isFailure(decoded)) return false
              const access = decoded.success

              const deleted = access.deleted

              if (deleted !== undefined) {
                return Match.value(deleted).pipe(
                  Match.when(
                    'mix',
                    () => operation === 'delete_saved_mix' && access.mixId !== undefined,
                  ),
                  Match.when(
                    'collection',
                    () => operation === 'delete_collection' && access.collectionId !== undefined,
                  ),
                  Match.exhaustive,
                )
              }

              if (access.mixId !== undefined) {
                const mixId = access.mixId

                const [row] = yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({ published: mixes.published })
                      .from(mixes)
                      .where(
                        and(
                          eq(mixes.id, mixId),
                          eq(mixes.userId, actor.actorId),
                          current.liveGuard,
                        ),
                      )
                      .limit(1),
                  catch: () => failure('unavailable'),
                })

                if (!row) return false

                if (access.privateOnly === true && row.published) return false
              }

              if (access.collectionId !== undefined) {
                const collectionId = access.collectionId

                const [row] = yield* Effect.tryPromise({
                  try: () =>
                    db
                      .select({ published: collections.published })
                      .from(collections)
                      .where(
                        and(
                          eq(collections.id, collectionId),
                          eq(collections.userId, actor.actorId),
                          current.liveGuard,
                        ),
                      )
                      .limit(1),
                  catch: () => failure('unavailable'),
                })

                if (!row) return false

                if (access.privateOnly === true && row.published) return false
              }

              return true
            }).pipe(
              Effect.catchTag('McpToolError', (error) =>
                error.code === 'access_denied' ? Effect.succeed(false) : Effect.fail(error),
              ),
            ),
          )

        const base = {
          key: {
            actorId: actor.actorId,
            clientId: actor.clientId,
            resource: actor.resource,
            operation,
            requestId,
          },
          normalizedInput,
          now,
          authorize,
        }

        if (!prepare) return operations.execute({ ...base, build: wrappedBuild })
        const prepareCommand = prepare

        return operations.execute({
          ...base,
          prepare: async () => {
            const prepared = await runPromise(prepareCommand(actor.actorId))

            if (prepared.status !== 'ready') return prepared

            return { status: 'ready' as const, build: wrappedBuild }
          },
        })
      },
      catch: () => failure('unavailable'),
    })

    if (response.status === 'unavailable') {
      yield* Effect.logError('mcp.listening.unavailable', { operation, dependency: 'operations' })
    }

    if (response.status !== 'applied' && response.status !== 'replayed')
      return yield* failure(response.status)

    return response.outcome.result
  })

  const decodeMixResult = (value: JsonValue) =>
    Schema.decodeUnknownEffect(SavedMixCommandResult)(value).pipe(
      Effect.mapError(() => failure('unavailable')),
    )

  const decodeCollectionResult = (value: JsonValue) =>
    Schema.decodeUnknownEffect(CollectionCommandResult)(value).pipe(
      Effect.mapError(() => failure('unavailable')),
    )

  const saveMix = Effect.fn('ListeningMcp.saveMix')(function* (input: typeof SaveMixInput.Type) {
    const actor = yield* checkpoint('save_mix')

    const source = yield* parseListeningSource(input.url).pipe(
      Effect.mapError(() => failure('invalid_input')),
    )

    const [existing] = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ id: mixes.id, revision: mixes.revision })
          .from(mixes)
          .where(and(eq(mixes.userId, actor.actorId), eq(mixes.url, source.url), actor.liveGuard))
          .limit(1),
      catch: () => failure('unavailable'),
    })

    const mixId = existing?.id ?? crypto.randomUUID()
    const revision = existing?.revision ?? 1
    const now = yield* Clock.currentTimeMillis
    const title = input.title.trim()
    const result = { mixId, version: `revision:${revision}` }

    const value = yield* execute(
      'save_mix',
      input.requestId,
      { url: source.url, title },
      (ctx, actorId) => ({
        statements: [
          ctx.prepare(sql`insert into saved_mixes (id,user_id,url,platform,embed_url,title,notes,status,published,created_at,revision,last_operation_id)
          select ${mixId},${actorId},${source.url},${source.platform},${source.embedUrl},${title},'','to-listen',0,${now},1,${ctx.attemptId}
          where ${ctx.fence}
          on conflict(user_id,url) do update set last_operation_id=${ctx.attemptId}
          where saved_mixes.id=${mixId} and saved_mixes.user_id=${actorId} and saved_mixes.revision=${revision}
          and ${ctx.fence}`),
        ],
        assertApplied: sql`exists(select 1 from saved_mixes where id=${mixId} and user_id=${actorId} and last_operation_id=${ctx.attemptId})`,
        outcome: { result, revision: result.version, access: { mixId, privateOnly: false } },
      }),
    )

    return yield* decodeMixResult(value)
  })

  const saveMixes = Effect.fn('ListeningMcp.saveMixes')(function* (
    input: typeof SaveMixesInput.Type,
  ) {
    const actor = yield* checkpoint('save_mixes')

    const parsed = yield* Schema.decodeUnknownEffect(SaveMixesInput, {
      onExcessProperty: 'error',
    })(input).pipe(Effect.mapError(() => failure('invalid_input')))

    const now = yield* Clock.currentTimeMillis

    const normalized = yield* Effect.forEach(parsed.items, (item) =>
      Effect.gen(function* () {
        const source = yield* parseListeningSource(item.url).pipe(
          Effect.mapError(() => failure('invalid_input')),
        )

        const title = item.title.trim()

        if (!title) return yield* failure('invalid_input')

        return { url: source.url, platform: source.platform, embedUrl: source.embedUrl, title }
      }),
    )

    const unique: Array<(typeof normalized)[number]> = []
    const seen = new Set<string>()

    for (const item of normalized) {
      if (seen.has(item.url)) continue

      seen.add(item.url)
      unique.push(item)
    }

    const result = yield* Schema.decodeUnknownEffect(SavedMixesCommandResult)({
      accepted: normalized.length,
      unique: unique.length,
      duplicates: normalized.length - unique.length,
    }).pipe(Effect.mapError(() => failure('unavailable')))

    const urlChunks: Array<Array<string>> = []

    for (let index = 0; index < unique.length; index += 25)
      urlChunks.push(unique.slice(index, index + 25).map((item) => item.url))

    const value = yield* execute(
      'save_mixes',
      parsed.requestId,
      { items: normalized.map((item) => ({ url: item.url, title: item.title })) },
      (ctx, actorId) => ({
        statements: unique.map((item) =>
          ctx.prepare(
            markSavedMixQuery(db, {
              id: crypto.randomUUID(),
              actorId,
              url: item.url,
              platform: item.platform,
              embedUrl: item.embedUrl,
              title: item.title,
              marker: ctx.attemptId,
              createdAt: now,
              guard: ctx.fence,
            }).getSQL(),
          ),
        ),
        assertApplied: sql`${ctx.fence} AND (select count(*) from saved_mixes where user_id=${actorId} and last_operation_id=${ctx.attemptId}) = ${unique.length}`,
        outcome: {
          result,
          revision: null,
          access: { batch: 'save_mixes', count: unique.length },
        },
      }),
      undefined,
      (access, liveGuard) =>
        Effect.gen(function* () {
          const decoded = yield* Effect.result(Schema.decodeUnknownEffect(SavedMixesAccess)(access))

          if (Result.isFailure(decoded)) return false

          if (decoded.success.count !== unique.length) return false

          let matched = 0

          for (const chunk of urlChunks) {
            const rows = yield* Effect.tryPromise({
              try: () =>
                db
                  .select({ url: mixes.url })
                  .from(mixes)
                  .where(
                    and(eq(mixes.userId, actor.actorId), inArray(mixes.url, chunk), liveGuard),
                  ),
              catch: () => failure('unavailable'),
            })

            matched += rows.length
          }

          return matched === unique.length
        }),
    )

    return yield* Schema.decodeUnknownEffect(SavedMixesCommandResult)(value).pipe(
      Effect.mapError(() => failure('unavailable')),
    )
  })

  const updateMix = Effect.fn('ListeningMcp.updateMix')(function* (
    operation: 'update_listening_notes' | 'set_listening_status' | 'update_listening_title',
    input:
      | typeof UpdateListeningNotesInput.Type
      | typeof SetListeningStatusInput.Type
      | typeof UpdateListeningTitleInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))
    const result = { mixId: input.mixId, version: `revision:${revision + 1}` }
    let values: MixUpdateValues
    let normalizedInput: JsonValue

    if ('notes' in input) {
      values = { notes: input.notes }
      normalizedInput = {
        mixId: input.mixId,
        expectedVersion: input.expectedVersion,
        notes: input.notes,
      }
    } else if ('status' in input) {
      values = { status: input.status }
      normalizedInput = {
        mixId: input.mixId,
        expectedVersion: input.expectedVersion,
        status: input.status,
      }
    } else {
      const title = input.title.trim()
      values = { title }
      normalizedInput = {
        mixId: input.mixId,
        expectedVersion: input.expectedVersion,
        title,
      }
    }

    const value = yield* execute(
      operation,
      input.requestId,
      normalizedInput,
      (ctx, actorId) => {
        const query = updateMixQuery(db, {
          actorId,
          mixId: input.mixId,
          expectedRevision: revision,
          marker: ctx.attemptId,
          guard: ctx.fence,
          values,
        })

        return {
          statements: [ctx.prepare(query.getSQL())],
          assertApplied: mixAttemptWinner(actorId, input.mixId, ctx.attemptId),
          outcome: {
            result,
            revision: result.version,
            access: { mixId: input.mixId, privateOnly: false },
          },
        }
      },
      (actorId) => prepareMix(actorId, input.mixId, revision),
    )

    return yield* decodeMixResult(value)
  })

  const setListeningPublished = Effect.fn('ListeningMcp.setListeningPublished')(function* (
    input: typeof SetListeningPublishedInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))
    const result = { mixId: input.mixId, version: `revision:${revision + 1}` }

    const value = yield* execute(
      'set_listening_published',
      input.requestId,
      {
        mixId: input.mixId,
        expectedVersion: input.expectedVersion,
        published: input.published,
      },
      (ctx, actorId) => {
        const query = updateMixQuery(db, {
          actorId,
          mixId: input.mixId,
          expectedRevision: revision,
          marker: ctx.attemptId,
          guard: ctx.fence,
          values: { published: input.published },
        })

        return {
          statements: [ctx.prepare(query.getSQL())],
          assertApplied: mixAttemptWinner(actorId, input.mixId, ctx.attemptId),
          outcome: {
            result,
            revision: result.version,
            access: { mixId: input.mixId, privateOnly: false },
          },
        }
      },
      (actorId) => prepareMix(actorId, input.mixId, revision),
    )

    return yield* decodeMixResult(value)
  })

  const deleteSavedMix = Effect.fn('ListeningMcp.deleteSavedMix')(function* (
    input: typeof DeleteSavedMixInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))

    const result = {
      mixId: input.mixId,
      version: input.expectedVersion,
      deleted: true,
    }

    const value = yield* execute(
      'delete_saved_mix',
      input.requestId,
      { mixId: input.mixId, expectedVersion: input.expectedVersion },
      (ctx, actorId) => {
        const claim = mixDeleteClaimQuery(db, {
          actorId,
          mixId: input.mixId,
          expectedRevision: revision,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        const fanout = mixDeleteFanoutQuery(db, {
          actorId,
          mixId: input.mixId,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        const deletion = mixDeleteQuery(db, {
          actorId,
          mixId: input.mixId,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        const winner = mixAttemptWinner(actorId, input.mixId, ctx.attemptId)

        return {
          statements: [
            ctx.prepare(claim.getSQL()),
            ctx.assert(sql`${winner} and ${ctx.fence}`),
            ctx.prepare(fanout.getSQL()),
            ctx.prepare(deletion.getSQL()),
          ],
          assertApplied: sql`not exists(select 1 from saved_mixes where id=${input.mixId})`,
          outcome: {
            result,
            revision: input.expectedVersion,
            access: { mixId: input.mixId, deleted: 'mix' },
          },
        }
      },
      (actorId) => prepareMixDelete(actorId, input.mixId, revision),
    )

    return yield* Schema.decodeUnknownEffect(SavedMixDeletedResult)(value).pipe(
      Effect.mapError(() => failure('unavailable')),
    )
  })

  const createCollection = Effect.fn('ListeningMcp.createCollection')(function* (
    input: typeof CreateCollectionInput.Type,
  ) {
    const collectionId = crypto.randomUUID()
    const result = { collectionId, version: 'revision:1' }
    const now = yield* Clock.currentTimeMillis
    const normalizedInput = { title: input.title.trim(), description: input.description ?? '' }

    const value = yield* execute(
      'create_collection',
      input.requestId,
      normalizedInput,
      (ctx, actorId) => {
        const query = insertCollectionQuery(db, {
          id: collectionId,
          actorId,
          title: input.title.trim(),
          description: input.description ?? '',
          published: false,
          marker: ctx.attemptId,
          createdAt: now,
          guard: ctx.fence,
        })

        return {
          statements: [ctx.prepare(query.getSQL())],
          assertApplied: collectionAttemptWinner(actorId, collectionId, ctx.attemptId),
          outcome: {
            result,
            revision: result.version,
            access: { collectionId, privateOnly: true },
          },
        }
      },
    )

    return yield* decodeCollectionResult(value)
  })

  const updateCollection = Effect.fn('ListeningMcp.updateCollection')(function* (
    input: typeof UpdateCollectionInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))
    const result = { collectionId: input.collectionId, version: `revision:${revision + 1}` }

    const values: CollectionUpdateValues = {}

    if (input.title !== undefined) values.title = input.title.trim()

    if (input.description !== undefined) values.description = input.description

    const normalizedInput = {
      collectionId: input.collectionId,
      expectedVersion: input.expectedVersion,
      title: input.title?.trim() ?? null,
      description: input.description ?? null,
    }

    const value = yield* execute(
      'update_collection',
      input.requestId,
      normalizedInput,
      (ctx, actorId) => {
        const query = updateCollectionQuery(db, {
          actorId,
          collectionId: input.collectionId,
          expectedRevision: revision,
          marker: ctx.attemptId,
          guard: ctx.fence,
          values,
        })

        return {
          statements: [ctx.prepare(query.getSQL())],
          assertApplied: collectionAttemptWinner(actorId, input.collectionId, ctx.attemptId),
          outcome: {
            result,
            revision: result.version,
            access: { collectionId: input.collectionId, privateOnly: false },
          },
        }
      },
      (actorId) => prepareCollection(actorId, input.collectionId, revision),
    )

    return yield* decodeCollectionResult(value)
  })

  const setCollectionPublished = Effect.fn('ListeningMcp.setCollectionPublished')(function* (
    input: typeof SetCollectionPublishedInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))
    const result = { collectionId: input.collectionId, version: `revision:${revision + 1}` }

    const value = yield* execute(
      'set_collection_published',
      input.requestId,
      {
        collectionId: input.collectionId,
        expectedVersion: input.expectedVersion,
        published: input.published,
      },
      (ctx, actorId) => {
        const query = updateCollectionQuery(db, {
          actorId,
          collectionId: input.collectionId,
          expectedRevision: revision,
          marker: ctx.attemptId,
          guard: ctx.fence,
          values: { published: input.published },
        })

        return {
          statements: [ctx.prepare(query.getSQL())],
          assertApplied: collectionAttemptWinner(actorId, input.collectionId, ctx.attemptId),
          outcome: {
            result,
            revision: result.version,
            access: { collectionId: input.collectionId, privateOnly: false },
          },
        }
      },
      (actorId) => prepareCollection(actorId, input.collectionId, revision),
    )

    return yield* decodeCollectionResult(value)
  })

  const setCollectionMembership = Effect.fn('ListeningMcp.setCollectionMembership')(function* (
    input: typeof SetCollectionMembershipInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))
    const result = { collectionId: input.collectionId, version: `revision:${revision + 1}` }

    const value = yield* execute(
      'set_collection_membership',
      input.requestId,
      {
        collectionId: input.collectionId,
        mixId: input.mixId,
        expectedVersion: input.expectedVersion,
        included: input.included,
      },
      (ctx, actorId) => {
        const claim = membershipClaimQuery(db, {
          actorId,
          collectionId: input.collectionId,
          mixId: input.mixId,
          expectedRevision: revision,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        const mutation = membershipMutationQuery(db, {
          actorId,
          collectionId: input.collectionId,
          mixId: input.mixId,
          included: input.included,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        return {
          statements: [ctx.prepare(claim.getSQL()), ctx.prepare(mutation.getSQL())],
          assertApplied: collectionAttemptWinner(actorId, input.collectionId, ctx.attemptId),
          outcome: {
            result,
            revision: result.version,
            access: {
              collectionId: input.collectionId,
              mixId: input.mixId,
              privateOnly: false,
            },
          },
        }
      },
      (actorId) => prepareMembership(actorId, input.collectionId, input.mixId, revision),
    )

    return yield* decodeCollectionResult(value)
  })

  const deleteCollection = Effect.fn('ListeningMcp.deleteCollection')(function* (
    input: typeof DeleteCollectionInput.Type,
  ) {
    const revision = Number(input.expectedVersion.slice('revision:'.length))

    const result = {
      collectionId: input.collectionId,
      version: input.expectedVersion,
      deleted: true,
    }

    const value = yield* execute(
      'delete_collection',
      input.requestId,
      { collectionId: input.collectionId, expectedVersion: input.expectedVersion },
      (ctx, actorId) => {
        const claim = collectionDeleteClaimQuery(db, {
          actorId,
          collectionId: input.collectionId,
          expectedRevision: revision,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        const deletion = collectionDeleteQuery(db, {
          actorId,
          collectionId: input.collectionId,
          attemptId: ctx.attemptId,
          guard: ctx.fence,
        })

        const winner = collectionAttemptWinner(actorId, input.collectionId, ctx.attemptId)

        return {
          statements: [
            ctx.prepare(claim.getSQL()),
            ctx.assert(sql`${winner} and ${ctx.fence}`),
            ctx.prepare(deletion.getSQL()),
          ],
          assertApplied: sql`not exists(select 1 from listening_collections where id=${input.collectionId})`,
          outcome: {
            result,
            revision: input.expectedVersion,
            access: { collectionId: input.collectionId, deleted: 'collection' },
          },
        }
      },
      (actorId) => prepareCollection(actorId, input.collectionId, revision, true),
    )

    return yield* Schema.decodeUnknownEffect(CollectionDeletedResult)(value).pipe(
      Effect.mapError(() => failure('unavailable')),
    )
  })

  return {
    saveMix,
    saveMixes,
    createCollection,
    updateCollection,
    setCollectionMembership,
    setListeningPublished,
    setCollectionPublished,
    deleteSavedMix,
    deleteCollection,
    updateListeningNotes: (input: typeof UpdateListeningNotesInput.Type) =>
      updateMix('update_listening_notes', input),
    updateListeningTitle: (input: typeof UpdateListeningTitleInput.Type) =>
      updateMix('update_listening_title', input),
    setListeningStatus: (input: typeof SetListeningStatusInput.Type) =>
      updateMix('set_listening_status', input),
  }
})

/** Private commands require request-scoped authority and the common atomic receipt store. */
export class ListeningCommandService extends Context.Service<
  ListeningCommandService,
  Effect.Success<typeof makeCommands>
>()('gbfm/mcp/ListeningCommandService') {}

export const ListeningCommandServiceLive = Layer.effect(ListeningCommandService, makeCommands)
