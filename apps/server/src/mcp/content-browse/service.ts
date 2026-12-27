import { Context, Effect, Layer, Schema } from 'effect'

import { Database } from '@/db/layer'
import { AudioService } from '@/services/audio.service'
import { publicListeningCollectionsPage } from '@/services/listening.service'
import { PostService } from '@/services/post.service'
import { ReleaseService } from '@/services/release.service'
import { ShowService } from '@/services/show.service'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { MAX_MCP_RESPONSE_BYTES } from '../wire-response'
import {
  GetPublicReleaseInput,
  ListManagedEditorialsInput,
  ListManagedMixesInput,
  ListManagedShowsInput,
  ListPublicAudioInput,
  ListPublicCollectionsInput,
  ListPublicShowsInput,
  ManagedEditorialPage,
  ManagedMixPage,
  ManagedShowPage,
  PublicAudioPage,
  PublicCollectionPage,
  PublicReleaseResult,
  PublicShowPage,
} from './contracts'

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Content browse unavailable.' })

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid content browse input.' })

const notFound = () => new McpToolError({ code: 'not_found', message: 'Release not found.' })

const denied = () =>
  new McpToolError({ code: 'access_denied', message: 'Content browse access denied.' })

const page = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: input.limit ?? 20,
  offset: input.offset ?? 0,
})

const make = Effect.gen(function* () {
  const authorization = yield* McpAuthorization
  const posts = yield* PostService
  const audio = yield* AudioService
  const shows = yield* ShowService
  const releases = yield* ReleaseService
  const database = yield* Database
  const config = yield* EditorialMcpConfig

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(config).pipe(
    Effect.mapError(unavailable),
  )

  const requireScope = (scope: 'creator:read' | 'content:read') =>
    authorization
      .requireScopes([scope])
      .pipe(
        Effect.mapError((error) =>
          error.code === 'access_denied'
            ? denied()
            : new McpToolError({ code: error.code, message: error.message }),
        ),
      )

  const bound = <A extends Schema.Json>(result: A): Effect.Effect<A, McpToolError> => {
    const bytes = new TextEncoder().encode(JSON.stringify(result)).byteLength

    return bytes > MAX_MCP_RESPONSE_BYTES ? Effect.fail(unavailable()) : Effect.succeed(result)
  }

  const listManagedEditorials = Effect.fn('ContentBrowse.listManagedEditorials')(function* (
    raw: typeof ListManagedEditorialsInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ListManagedEditorialsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const actor = yield* requireScope('creator:read')
    const { limit, offset } = page(input)
    const options: Parameters<typeof posts.getAllForEdit>[0] = { limit, offset, type: 'post' }

    if (input.draft !== undefined) options.draft = input.draft

    if (input.query !== undefined) options.q = input.query

    const result = yield* posts
      .getAllForEdit(options, actor.userId, actor.role)
      .pipe(Effect.mapError(unavailable))

    return yield* Schema.decodeUnknownEffect(ManagedEditorialPage)({
      endpoint,
      editorials: result.data.map((post) => ({
        postId: post.id,
        slug: post.slug,
        title: post.title,
        description: post.description,
        draft: post.draft,
        tags: post.tags ?? [],
        createdAt: post.createdAt.toISOString(),
        updatedAt: post.updatedAt.toISOString(),
      })),
      pagination: result.pagination,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  const listManagedMixes = Effect.fn('ContentBrowse.listManagedMixes')(function* (
    raw: typeof ListManagedMixesInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ListManagedMixesInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const actor = yield* requireScope('creator:read')
    const { limit, offset } = page(input)
    const options: Parameters<typeof audio.getByTypeForEdit>[1] = { limit, offset }

    if (input.tag !== undefined) options.tag = input.tag

    if (input.sort !== undefined) options.sort = input.sort

    if (input.order !== undefined) options.order = input.order

    const result = yield* audio
      .getByTypeForEdit('mix', options, actor.userId, actor.role)
      .pipe(Effect.mapError(unavailable))

    return yield* Schema.decodeUnknownEffect(ManagedMixPage)({
      endpoint,
      mixes: result.data.map((mix) => ({
        mixId: mix.id,
        slug: mix.slug,
        title: mix.title,
        description: mix.description,
        draft: mix.draft,
        revision: mix.revision,
        showId: mix.showId,
        episodeNumber: mix.episodeNumber,
        tags: mix.tags ?? [],
        createdAt: mix.createdAt.toISOString(),
        updatedAt: mix.updatedAt.toISOString(),
      })),
      pagination: result.pagination,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  const listManagedShows = Effect.fn('ContentBrowse.listManagedShows')(function* (
    raw: typeof ListManagedShowsInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ListManagedShowsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const actor = yield* requireScope('creator:read')
    const { limit, offset } = page(input)

    const result = yield* shows
      .getAllForEdit({ limit, offset }, actor.userId, actor.role)
      .pipe(Effect.mapError(unavailable))

    return yield* Schema.decodeUnknownEffect(ManagedShowPage)({
      endpoint,
      shows: result.data.map((show) => ({
        showId: show.id,
        slug: show.slug,
        title: show.title,
        description: show.description,
        draft: show.draft,
        revision: show.revision,
        tags: show.tags ?? [],
        createdAt: show.createdAt.toISOString(),
        updatedAt: show.updatedAt.toISOString(),
      })),
      pagination: result.pagination,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  const listPublicShows = Effect.fn('ContentBrowse.listPublicShows')(function* (
    raw: typeof ListPublicShowsInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ListPublicShowsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    yield* requireScope('content:read')
    const { limit, offset } = page(input)
    const result = yield* shows.getAll({ limit, offset }).pipe(Effect.mapError(unavailable))

    return yield* Schema.decodeUnknownEffect(PublicShowPage)({
      endpoint,
      shows: result.data.map((show) => ({
        showId: show.id,
        slug: show.slug,
        title: show.title,
        description: show.description,
        createdAt: show.createdAt.toISOString(),
        updatedAt: show.updatedAt.toISOString(),
        reviewUrl: new URL(`/shows/${encodeURIComponent(show.slug)}`, config.frontendUrl).href,
      })),
      pagination: result.pagination,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  const listPublicAudio = Effect.fn('ContentBrowse.listPublicAudio')(function* (
    raw: typeof ListPublicAudioInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ListPublicAudioInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    yield* requireScope('content:read')
    const { limit, offset } = page(input)
    const options: Parameters<typeof audio.getByType>[1] = { limit, offset }

    if (input.tag !== undefined) options.tag = input.tag

    const result = yield* audio
      .getByType(input.type ?? 'mix', options)
      .pipe(Effect.mapError(unavailable))

    return yield* Schema.decodeUnknownEffect(PublicAudioPage)({
      endpoint,
      audio: result.data.map((item) => ({
        audioId: item.id,
        type: item.type,
        slug: item.slug,
        title: item.title,
        description: item.description,
        createdAt: item.createdAt.toISOString(),
        updatedAt: item.updatedAt.toISOString(),
      })),
      pagination: result.pagination,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  const listPublicCollections = Effect.fn('ContentBrowse.listPublicCollections')(function* (
    raw: typeof ListPublicCollectionsInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(ListPublicCollectionsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    yield* requireScope('content:read')
    const { limit, offset } = page(input)

    const result = yield* publicListeningCollectionsPage({ limit, offset }).pipe(
      Effect.provideService(Database, database),
      Effect.mapError((error) => (error.reason === 'not-found' ? notFound() : unavailable())),
    )

    return yield* Schema.decodeUnknownEffect(PublicCollectionPage)({
      endpoint,
      collections: result.collections.map((collection) => ({
        collectionId: collection.id,
        title: collection.title,
        description: collection.description,
        ownerName: collection.ownerName,
      })),
      pagination: result.pagination,
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  const getPublicRelease = Effect.fn('ContentBrowse.getPublicRelease')(function* (
    raw: typeof GetPublicReleaseInput.Type,
  ) {
    const input = yield* Schema.decodeUnknownEffect(GetPublicReleaseInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    yield* requireScope('content:read')

    const release = yield* releases.getBySlug(input.slug).pipe(
      Effect.catchTags({
        NotFoundError: () => Effect.fail(notFound()),
        DatabaseError: () => Effect.fail(unavailable()),
      }),
    )

    return yield* Schema.decodeUnknownEffect(PublicReleaseResult)({
      endpoint,
      release: {
        releaseId: release.id,
        slug: release.slug,
        title: release.title,
        description: release.description,
        tags: release.tags ?? [],
        labelId: release.labelId,
        releaseDate: release.releaseDate === null ? null : release.releaseDate.toISOString(),
        streamingLinks: release.streamingLinks ?? null,
        createdAt: release.createdAt.toISOString(),
        updatedAt: release.updatedAt.toISOString(),
        reviewUrl: new URL(`/releases/${encodeURIComponent(release.slug)}`, config.frontendUrl)
          .href,
      },
    }).pipe(Effect.mapError(unavailable), Effect.flatMap(bound))
  })

  return {
    listManagedEditorials,
    listManagedMixes,
    listManagedShows,
    listPublicShows,
    listPublicAudio,
    listPublicCollections,
    getPublicRelease,
  }
})

export class ContentBrowseService extends Context.Service<
  ContentBrowseService,
  Effect.Success<typeof make>
>()('gbfm/mcp/ContentBrowse') {}

export const ContentBrowseServiceLayer = Layer.effect(ContentBrowseService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
