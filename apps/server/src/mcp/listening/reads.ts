import { and, desc, eq } from 'drizzle-orm'
import { Context, Effect, Layer, Schema } from 'effect'

import { user } from '@/db/auth.schema'
import { Database } from '@/db/layer'
import {
  listeningCollectionsTable as collections,
  listeningMembershipsTable as memberships,
  savedMixesTable as mixes,
} from '@/db/listening.schema'
import { ownedCollectionFilter, ownedMixFilter } from '@/services/listening-statements'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { McpToolError } from '../contracts'
import {
  CollectionDetailResult,
  CollectionMixesResult,
  CollectionPage,
  type CollectionMixesInput,
  type GetCollectionInput,
  type GetSavedMixInput,
  type ListeningPageInput,
  SavedMixDetailResult,
  SavedMixPage,
} from './contracts'

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Listening library unavailable.' })

const notFound = () => new McpToolError({ code: 'not_found', message: 'Listening item not found.' })

/** Bounded private projections; identity comes exclusively from current MCP authorization. */
export class ListeningReadService extends Context.Service<
  ListeningReadService,
  {
    readonly listSavedMixes: (
      input: typeof ListeningPageInput.Type,
    ) => Effect.Effect<typeof SavedMixPage.Type, McpToolError>
    readonly listCollections: (
      input: typeof ListeningPageInput.Type,
    ) => Effect.Effect<typeof CollectionPage.Type, McpToolError>
    readonly getSavedMix: (
      input: typeof GetSavedMixInput.Type,
    ) => Effect.Effect<typeof SavedMixDetailResult.Type, McpToolError>
    readonly getCollection: (
      input: typeof GetCollectionInput.Type,
    ) => Effect.Effect<typeof CollectionDetailResult.Type, McpToolError>
    readonly listCollectionMixes: (
      input: typeof CollectionMixesInput.Type,
    ) => Effect.Effect<typeof CollectionMixesResult.Type, McpToolError>
  }
>()('gbfm/mcp/ListeningReadService') {}

/** SQL filters owners before pagination; no unbounded library snapshot or cross-owner counts. */
export const ListeningReadServiceLive = Layer.effect(
  ListeningReadService,
  Effect.gen(function* () {
    const db = yield* Database
    const authorization = yield* McpAuthorization

    const authorize = authorization
      .listener(['listening:read'])
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

    const listSavedMixes = Effect.fn('ListeningMcp.listSavedMixes')(function* (
      input: typeof ListeningPageInput.Type,
    ) {
      const actor = yield* authorize
      const limit = input.limit ?? 20
      const offset = input.offset ?? 0

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select()
            .from(mixes)
            .where(ownedMixFilter(actor.userId))
            .orderBy(desc(mixes.createdAt), desc(mixes.id))
            .limit(limit + 1)
            .offset(offset),
        catch: unavailable,
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.unavailable', {
            operation: 'saved_mixes.list',
            dependency: 'database',
          }),
        ),
      )

      return yield* Schema.decodeUnknownEffect(SavedMixPage)({
        mixes: rows.slice(0, limit).map((row) => ({ ...row, version: `revision:${row.revision}` })),
        pagination: { limit, offset, hasMore: rows.length > limit },
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.projection_invalid', {
            operation: 'saved_mixes.list',
            dependency: 'projection',
          }),
        ),
        Effect.mapError(unavailable),
      )
    })

    const listCollections = Effect.fn('ListeningMcp.listCollections')(function* (
      input: typeof ListeningPageInput.Type,
    ) {
      const actor = yield* authorize
      const limit = input.limit ?? 20
      const offset = input.offset ?? 0

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: collections.id,
              title: collections.title,
              description: collections.description,
              published: collections.published,
              ownerName: user.name,
              revision: collections.revision,
            })
            .from(collections)
            .innerJoin(user, eq(user.id, collections.userId))
            .where(ownedCollectionFilter(actor.userId))
            .orderBy(desc(collections.createdAt), desc(collections.id))
            .limit(limit + 1)
            .offset(offset),
        catch: unavailable,
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.unavailable', {
            operation: 'collections.list',
            dependency: 'database',
          }),
        ),
      )

      return yield* Schema.decodeUnknownEffect(CollectionPage)({
        collections: rows
          .slice(0, limit)
          .map((row) => ({ ...row, version: `revision:${row.revision}` })),
        pagination: { limit, offset, hasMore: rows.length > limit },
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.projection_invalid', {
            operation: 'collections.list',
            dependency: 'projection',
          }),
        ),
        Effect.mapError(unavailable),
      )
    })

    const getSavedMix = Effect.fn('ListeningMcp.getSavedMix')(function* (
      input: typeof GetSavedMixInput.Type,
    ) {
      const actor = yield* authorize

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select()
            .from(mixes)
            .where(and(eq(mixes.id, input.mixId), ownedMixFilter(actor.userId)))
            .limit(1),
        catch: unavailable,
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.unavailable', {
            operation: 'saved_mix.get',
            dependency: 'database',
          }),
        ),
      )

      const [row] = rows

      if (!row) return yield* notFound()

      return yield* Schema.decodeUnknownEffect(SavedMixDetailResult)({
        mix: { ...row, version: `revision:${row.revision}` },
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.projection_invalid', {
            operation: 'saved_mix.get',
            dependency: 'projection',
          }),
        ),
        Effect.mapError(unavailable),
      )
    })

    const getCollection = Effect.fn('ListeningMcp.getCollection')(function* (
      input: typeof GetCollectionInput.Type,
    ) {
      const actor = yield* authorize

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: collections.id,
              title: collections.title,
              description: collections.description,
              published: collections.published,
              ownerName: user.name,
              revision: collections.revision,
            })
            .from(collections)
            .innerJoin(user, eq(user.id, collections.userId))
            .where(and(eq(collections.id, input.collectionId), ownedCollectionFilter(actor.userId)))
            .limit(1),
        catch: unavailable,
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.unavailable', {
            operation: 'collection.get',
            dependency: 'database',
          }),
        ),
      )

      const [row] = rows

      if (!row) return yield* notFound()

      return yield* Schema.decodeUnknownEffect(CollectionDetailResult)({
        collection: { ...row, version: `revision:${row.revision}` },
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.projection_invalid', {
            operation: 'collection.get',
            dependency: 'projection',
          }),
        ),
        Effect.mapError(unavailable),
      )
    })

    const listCollectionMixes = Effect.fn('ListeningMcp.listCollectionMixes')(function* (
      input: typeof CollectionMixesInput.Type,
    ) {
      const actor = yield* authorize
      const limit = input.limit ?? 20
      const offset = input.offset ?? 0

      const collectionRows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              id: collections.id,
              title: collections.title,
              description: collections.description,
              published: collections.published,
              ownerName: user.name,
              revision: collections.revision,
            })
            .from(collections)
            .innerJoin(user, eq(user.id, collections.userId))
            .where(and(eq(collections.id, input.collectionId), ownedCollectionFilter(actor.userId)))
            .limit(1),
        catch: unavailable,
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.unavailable', {
            operation: 'collections.mixes.read_collection',
            dependency: 'database',
          }),
        ),
      )

      const [collection] = collectionRows

      if (!collection) return yield* notFound()

      const rows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({ mix: mixes })
            .from(memberships)
            .innerJoin(mixes, eq(mixes.id, memberships.mixId))
            .where(
              and(eq(memberships.collectionId, input.collectionId), ownedMixFilter(actor.userId)),
            )
            .orderBy(desc(mixes.createdAt), desc(mixes.id))
            .limit(limit + 1)
            .offset(offset),
        catch: unavailable,
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.unavailable', {
            operation: 'collections.mixes.list',
            dependency: 'database',
          }),
        ),
      )

      return yield* Schema.decodeUnknownEffect(CollectionMixesResult)({
        collection: { ...collection, version: `revision:${collection.revision}` },
        mixes: rows
          .slice(0, limit)
          .map(({ mix }) => ({ ...mix, version: `revision:${mix.revision}` })),
        pagination: { limit, offset, hasMore: rows.length > limit },
      }).pipe(
        Effect.tapError(() =>
          Effect.logError('mcp.listening.projection_invalid', {
            operation: 'collections.mixes.list',
            dependency: 'projection',
          }),
        ),
        Effect.mapError(unavailable),
      )
    })

    return { listSavedMixes, listCollections, getSavedMix, getCollection, listCollectionMixes }
  }),
).pipe(Layer.provide(McpAuthorizationLive))
