import { DraftPostViewerPage } from '@gbfm/api/post'
import { PostId, type McpScope } from '@gbfm/core/editorial-mcp'
import { sql } from 'drizzle-orm'
import { Clock, Effect, Layer, Option, Predicate, Schema } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { Database, type DatabaseClient } from '@/db/layer'
import {
  canManageDraftPostViewers,
  draftPostViewerChange,
  listDraftPostViewers,
  type DraftPostViewerChange,
  type DraftPostViewerManager,
} from '@/services/draft-post-viewers'

import { McpAuthorization, McpAuthorizationLive, McpPermission } from '../authorization'
import { CommandAuthority } from '../command-authority'
import { CreateDraftInput, EditorialToolError, McpToolError } from '../contracts'
import { McpOperationStore } from '../operations/store'

const ReadScopes: ReadonlyArray<McpScope> = ['posts:read']

const WriteScopes: ReadonlyArray<McpScope> = ['posts:read', 'drafts:write']

const ViewerId = Schema.NonEmptyString.check(Schema.isMaxLength(200))

const ListInput = Schema.Struct({ postId: PostId, after: Schema.optionalKey(ViewerId) })

const ChangeInput = Schema.Struct({
  postId: PostId,
  viewerId: ViewerId,
  requestId: CreateDraftInput.fields.requestId,
})

const ChangeResult = Schema.Struct({ postId: PostId, viewerId: ViewerId, granted: Schema.Boolean })

export const DraftPostViewersToolkit = Toolkit.make(
  Tool.make('list_draft_post_viewers', {
    description:
      'List named viewers of your own unpublished editorial post. Requires posts:read and a postId. Pass the returned next cursor as after to continue. Returns names and handles, never email, source, or creator permissions.',
    parameters: ListInput,
    success: DraftPostViewerPage,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ReadScopes })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('add_draft_post_viewer', {
    description:
      'Give one named GBFM account view-only access to your own unpublished editorial. Supply postId, viewerId and a UUIDv4 requestId. Requires posts:read and drafts:write. The viewer reads /editorial/:slug while signed in and receives no byline, editing rights or notification. Retry with the identical requestId and inputs within 24 hours.',
    parameters: ChangeInput,
    success: ChangeResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: WriteScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('revoke_draft_post_viewer', {
    description:
      'Remove one named viewer from your own unpublished editorial. Supply postId, viewerId and a UUIDv4 requestId. Requires posts:read and drafts:write. Does not change creators. Retry with the identical requestId and inputs within 24 hours.',
    parameters: ChangeInput,
    success: ChangeResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: WriteScopes })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Draft viewer operation unavailable.' })

const owned = (userId: string): DraftPostViewerManager => ({ userId, access: 'owned' })

const changeViewer = Effect.fn('mcp.changeDraftPostViewer')(function* (
  db: DatabaseClient,
  operations: typeof McpOperationStore.Service,
  input: typeof ChangeInput.Type,
  action: DraftPostViewerChange['action'],
) {
  const requestAuthority = yield* Effect.serviceOption(CommandAuthority)

  if (Option.isNone(requestAuthority))
    return yield* new McpToolError({
      code: 'access_denied',
      message: 'Command authority required.',
    })

  const authority = requestAuthority.value
  const checkpoint = yield* authority.checkpoint(WriteScopes)
  const manager = owned(checkpoint.actorId)
  const { postId, viewerId, requestId } = input

  const canManage = canManageDraftPostViewers(postId, manager).pipe(
    Effect.provideService(Database, db),
  )

  if (!(yield* canManage.pipe(Effect.mapError(unavailable))))
    return yield* new McpToolError({ code: 'not_found', message: 'Draft editorial not found.' })

  const now = yield* Clock.currentTimeMillis
  const granted = action === 'add'
  const result = { postId, viewerId, granted }
  const change = { postId, viewerId, action }
  const runPromise = Effect.runPromiseWith(yield* Effect.context())

  const receipt = yield* Effect.tryPromise({
    try: () =>
      operations.execute({
        key: { ...checkpoint, operation: 'change_draft_post_viewer', requestId },
        normalizedInput: [postId, viewerId, action],
        now,
        authorize: () =>
          runPromise(
            authority.checkpoint(WriteScopes).pipe(
              Effect.flatMap((fresh) =>
                fresh.actorId === checkpoint.actorId &&
                fresh.clientId === checkpoint.clientId &&
                fresh.resource === checkpoint.resource
                  ? canManage
                  : Effect.succeed(false),
              ),
              Effect.catchTag('McpToolError', (error) =>
                error.code === 'access_denied' ? Effect.succeed(false) : Effect.fail(error),
              ),
            ),
          ),
        prepare: async () => {
          const plan = draftPostViewerChange(db, change, manager, now, checkpoint.liveGuard)
          const eligible = await db.get(sql`SELECT 1 WHERE ${plan.eligible}`)

          if (!eligible) return { status: 'not_found' }

          return {
            status: 'ready',
            build: (context) => {
              const fenced = draftPostViewerChange(
                db,
                change,
                manager,
                now,
                sql`${checkpoint.liveGuard} AND ${context.fence}`,
              )

              return {
                statements: [context.prepare(fenced.mutation.getSQL())],
                assertApplied: fenced.applied,
                outcome: { result, access: null, revision: null },
              }
            },
          }
        },
      }),
    catch: unavailable,
  })

  if (receipt.status === 'applied' || receipt.status === 'replayed')
    return yield* Schema.decodeUnknownEffect(ChangeResult)(receipt.outcome.result).pipe(
      Effect.mapError(unavailable),
    )

  return yield* new McpToolError({
    code: receipt.status,
    message: 'Draft viewer change could not be completed.',
  })
})

export const DraftPostViewerHandlersLive = DraftPostViewersToolkit.toLayer(
  Effect.gen(function* () {
    const db = yield* Database
    const operations = yield* McpOperationStore
    const auth = yield* McpAuthorization

    return {
      list_draft_post_viewers: Effect.fn('mcp.listDraftPostViewers')(function* (input) {
        const actor = yield* auth.requireScopes(ReadScopes)

        return yield* listDraftPostViewers(input.postId, owned(actor.userId), input.after).pipe(
          Effect.provideService(Database, db),
          Effect.mapError(
            (error) =>
              new EditorialToolError({
                code: Predicate.isTagged(error, 'NotFoundError') ? 'not_found' : 'unavailable',
                message: 'Draft viewers could not be listed.',
              }),
          ),
        )
      }),
      add_draft_post_viewer: (input) => changeViewer(db, operations, input, 'add'),
      revoke_draft_post_viewer: (input) => changeViewer(db, operations, input, 'revoke'),
    }
  }),
).pipe(Layer.provide(McpAuthorizationLive))
