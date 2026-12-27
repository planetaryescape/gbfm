import type { McpScope } from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import {
  DraftMusicReferenceChange,
  transitionDraftMusicReferences,
  type DraftMusicTarget,
} from '@gbfm/core/post-music-references'
import { Clock, Context, Effect, Layer, Option, Predicate, Schema } from 'effect'

import { changesPostMusicPrimary } from '@/db/guarded-post-update'
import { Database } from '@/db/layer'
import { canonicalContentTags } from '@/lib/content-tags'
import { validateCreatorUserIds } from '@/services/creator-command/user-validation'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EditorialToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { boundEditorialWireResult } from '../editorial-music/content'
import {
  checkpointEditorialCommand,
  editorialOperationKeys,
  saveEditorialChange,
} from '../editorial-music/save'
import type { EditorialSnapshot } from '../editorial-music/snapshot'
import { draftMusicTargetsGuard, readDraftMusicTarget } from '../editorial-music/targets'
import { projectPost, unavailable } from '../model'
import {
  EditorialAuthoringResult,
  SetEditorialCoauthorsInput,
  SetMicroMusicInput,
  SetPublishedEditorialTagsInput,
} from './contracts'
import { authoringConflict, loadOwnedAuthoringPost, replayAuthoringOperation } from './save'

const invalid = () =>
  new EditorialToolError({ code: 'invalid_input', message: 'Invalid editorial authoring input.' })

const frozen = () =>
  new EditorialToolError({
    code: 'invalid_input',
    message: 'Managed published music associations are frozen.',
  })

const selfRemoval = () =>
  new EditorialToolError({
    code: 'invalid_input',
    message:
      'Coauthor edits must retain your own user ID; removing your own authorship or transferring ownership is not supported by this tool.',
  })

const make = Effect.gen(function* () {
  const db = yield* Database
  const authorization = yield* McpAuthorization
  const config = yield* EditorialMcpConfig

  const endpoint = {
    environment: config.environment,
    resourceUrl: config.resourceUrl,
    frontendUrl: config.frontendUrl,
  }

  const authorizeFor = (scopes: ReadonlyArray<McpScope>) =>
    authorization.requireScopes(scopes).pipe(
      Effect.mapError(
        (error) => new EditorialToolError({ code: error.code, message: error.message }),
      ),
      Effect.flatMap((actor) =>
        checkpointEditorialCommand(scopes, actor.userId).pipe(
          Effect.map((checkpoint) => ({ ...actor, liveGuard: checkpoint.liveGuard })),
        ),
      ),
    )

  const projectAuthoringResult = (post: EditorialSnapshot) =>
    Effect.gen(function* () {
      const projected = yield* projectPost(post, config)

      return yield* Schema.decodeUnknownEffect(EditorialAuthoringResult)({
        endpoint,
        post: {
          ...projected,
          musicEntityType: post.musicEntityType,
          musicEntityId: post.musicEntityId,
        },
      }).pipe(Effect.mapError(unavailable))
    })

  const setPublishedEditorialTags = Effect.fn('EditorialAuthoring.setPublishedTags')(function* (
    raw: typeof SetPublishedEditorialTagsInput.Type,
  ) {
    const authorize = authorizeFor(['posts:read', 'creator:write'])
    const actor = yield* authorize

    const input = yield* Schema.decodeUnknownEffect(SetPublishedEditorialTagsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const operation = yield* editorialOperationKeys(
      actor.userId,
      input.requestId,
      JSON.stringify([
        'set_published_editorial_tags',
        input.postId,
        input.expectedVersion,
        input.tags,
      ]),
    )

    const replay = replayAuthoringOperation(
      db,
      actor.userId,
      operation,
      EditorialAuthoringResult,
      authorize,
      'published-editorial',
    )

    const existing = yield* replay

    if (Option.isSome(existing)) return existing.value

    const previous = yield* loadOwnedAuthoringPost(
      db,
      input.postId,
      actor.userId,
      'published-editorial',
    )

    const before = yield* projectPost(previous, config)

    if (before.version !== input.expectedVersion) {
      const concurrent = yield* replay

      if (Option.isSome(concurrent)) return concurrent.value

      return yield* authoringConflict()
    }

    const tags = canonicalContentTags(input.tags)

    if (tags.length > 20 || tags.some((tag) => tag.length > 100)) return yield* invalid()

    const now = new Date(Math.max(yield* Clock.currentTimeMillis, previous.updatedAt.getTime() + 1))
    const next = { ...previous, tags, updatedAt: now }
    const result = yield* projectAuthoringResult(next)

    yield* boundEditorialWireResult(result)
    const current = yield* authorize
    yield* saveEditorialChange(
      db,
      actor.userId,
      previous,
      { tags },
      {
        ...operation,
        actorId: actor.userId,
        postId: previous.id,
        result: JSON.stringify(result),
        createdAt: now,
      },
      undefined,
      current.liveGuard,
      [],
      'authored',
    )
    const committed = yield* replay

    if (Option.isNone(committed)) return yield* authoringConflict()

    return committed.value
  })

  const setEditorialCoauthors = Effect.fn('EditorialAuthoring.setCoauthors')(function* (
    raw: typeof SetEditorialCoauthorsInput.Type,
  ) {
    const authorize = authorizeFor(['posts:read', 'creator:write'])
    const actor = yield* authorize

    const input = yield* Schema.decodeUnknownEffect(SetEditorialCoauthorsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const operation = yield* editorialOperationKeys(
      actor.userId,
      input.requestId,
      JSON.stringify([
        'set_editorial_coauthors',
        input.postId,
        input.expectedVersion,
        input.creatorIds,
      ]),
    )

    const replay = replayAuthoringOperation(
      db,
      actor.userId,
      operation,
      EditorialAuthoringResult,
      authorize,
      'editorial',
    )

    const existing = yield* replay

    if (Option.isSome(existing)) return existing.value

    const previous = yield* loadOwnedAuthoringPost(db, input.postId, actor.userId, 'editorial')
    const before = yield* projectPost(previous, config)

    if (before.version !== input.expectedVersion) {
      const concurrent = yield* replay

      if (Option.isSome(concurrent)) return concurrent.value

      return yield* authoringConflict()
    }

    if (!input.creatorIds.includes(actor.userId)) return yield* selfRemoval()

    yield* validateCreatorUserIds(db, input.creatorIds, 'Choose existing post coauthors.').pipe(
      Effect.mapError((error) =>
        Predicate.isTagged(error, 'ValidationError') ? invalid() : unavailable(),
      ),
    )

    const creators = yield* Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: UserId })))(
      input.creatorIds.map((id) => ({ id })),
    ).pipe(Effect.mapError(invalid))

    const now = new Date(Math.max(yield* Clock.currentTimeMillis, previous.updatedAt.getTime() + 1))
    const next = { ...previous, creators, updatedAt: now }
    const result = yield* projectAuthoringResult(next)

    yield* boundEditorialWireResult(result)
    const current = yield* authorize
    yield* saveEditorialChange(
      db,
      actor.userId,
      previous,
      { creatorIds: input.creatorIds },
      {
        ...operation,
        actorId: actor.userId,
        postId: previous.id,
        result: JSON.stringify(result),
        createdAt: now,
      },
      undefined,
      current.liveGuard,
      [],
      'authored',
    )
    const committed = yield* replay

    if (Option.isNone(committed)) return yield* authoringConflict()

    return committed.value
  })

  const setMicroMusic = Effect.fn('EditorialAuthoring.setMicroMusic')(function* (
    raw: typeof SetMicroMusicInput.Type,
  ) {
    const authorize = authorizeFor(['posts:read', 'micros:publish'])
    const actor = yield* authorize

    const input = yield* Schema.decodeUnknownEffect(SetMicroMusicInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const musicKey =
      input.musicEntityType === null || input.musicEntityId === null
        ? null
        : `${input.musicEntityType}:${input.musicEntityId.toLowerCase()}`

    const operation = yield* editorialOperationKeys(
      actor.userId,
      input.requestId,
      JSON.stringify(['set_micro_music', input.postId, input.expectedVersion, musicKey]),
    )

    const replay = replayAuthoringOperation(
      db,
      actor.userId,
      operation,
      EditorialAuthoringResult,
      authorize,
      'micro',
    )

    const existing = yield* replay

    if (Option.isSome(existing)) return existing.value

    const previous = yield* loadOwnedAuthoringPost(db, input.postId, actor.userId, 'micro')
    const before = yield* projectPost(previous, config)

    if (before.version !== input.expectedVersion) {
      const concurrent = yield* replay

      if (Option.isSome(concurrent)) return concurrent.value

      return yield* authoringConflict()
    }

    let primary: DraftMusicTarget | null = null

    if (input.musicEntityType !== null && input.musicEntityId !== null) {
      const display = yield* readDraftMusicTarget(db, {
        entityType: input.musicEntityType,
        entityId: input.musicEntityId,
      })

      primary = display.target
    }

    const state = yield* transitionDraftMusicReferences(
      { musicReferences: previous.musicReferences, managed: previous.musicReferencesManaged },
      DraftMusicReferenceChange.cases.LegacyPrimary.make({ primary }),
    ).pipe(Effect.mapError(invalid))

    const now = new Date(Math.max(yield* Clock.currentTimeMillis, previous.updatedAt.getTime() + 1))

    const next: EditorialSnapshot = {
      ...previous,
      musicReferences: state.musicReferences,
      storedMusicReferences: state.musicReferences,
      musicReferencesManaged: state.managed,
      musicEntityType: state.musicReferences.primary?.entityType ?? null,
      musicEntityId: state.musicReferences.primary?.entityId ?? null,
      updatedAt: now,
    }

    if (
      previous.musicReferencesManaged &&
      !previous.draft &&
      changesPostMusicPrimary(previous, {
        musicEntityType: next.musicEntityType,
        musicEntityId: next.musicEntityId,
      })
    )
      return yield* frozen()

    const result = yield* projectAuthoringResult(next)

    yield* boundEditorialWireResult(result)
    const current = yield* authorize
    yield* saveEditorialChange(
      db,
      actor.userId,
      previous,
      { musicReferences: state.musicReferences, managed: state.managed },
      {
        ...operation,
        actorId: actor.userId,
        postId: previous.id,
        result: JSON.stringify(result),
        createdAt: now,
      },
      draftMusicTargetsGuard(db, state.musicReferences.references, now),
      current.liveGuard,
      [],
      'authored',
    )
    const committed = yield* replay

    if (Option.isNone(committed)) return yield* authoringConflict()

    return committed.value
  })

  return { setPublishedEditorialTags, setEditorialCoauthors, setMicroMusic }
})

export class EditorialAuthoringService extends Context.Service<
  EditorialAuthoringService,
  Effect.Success<typeof make>
>()('gbfm/mcp/EditorialAuthoringService') {}

export const EditorialAuthoringServiceLayer = Layer.effect(EditorialAuthoringService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
