import { Context, Effect, Layer, Schema } from 'effect'

import { ProfileService } from '@/services/profile.service'
import { UserService } from '@/services/user.service'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EditorialToolError, EndpointIdentity } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import {
  GetPublicProfileDetailsResult,
  ListPublicDjsResult,
  PeoplePageInput,
  PublicProfileDetailsInput,
  SearchCreatorsInput,
  SearchCreatorsResult,
} from './contracts'

const unavailable = (message = 'People directory unavailable.') =>
  new EditorialToolError({ code: 'unavailable', message })

const invalid = () =>
  new EditorialToolError({ code: 'invalid_input', message: 'Invalid people-read input.' })

const notFound = () => new EditorialToolError({ code: 'not_found', message: 'Profile not found.' })

const boundResult = <A>(result: A) =>
  new TextEncoder().encode(JSON.stringify(result)).byteLength > 256 * 1024
    ? Effect.fail(unavailable('People-read response exceeds the supported size limit.'))
    : Effect.succeed(result)

const makePeopleRead = Effect.gen(function* () {
  const authorization = yield* McpAuthorization
  const users = yield* UserService
  const profiles = yield* ProfileService
  const config = yield* EditorialMcpConfig

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(config).pipe(
    Effect.mapError(() => unavailable('People-read endpoint unavailable.')),
  )

  const listPublicDjs = Effect.fn('PeopleRead.listPublicDjs')(function* (
    raw: typeof PeoplePageInput.Type,
  ) {
    yield* authorization.requireScopes(['content:read'])

    const input = yield* Schema.decodeUnknownEffect(PeoplePageInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const limit = input.limit ?? 20
    const offset = input.offset ?? 0

    const page = yield* users
      .listDjsPage({ limit, offset })
      .pipe(Effect.mapError(() => unavailable('DJ directory unavailable.')))

    return yield* Schema.decodeUnknownEffect(ListPublicDjsResult)({
      endpoint,
      djs: page.data,
      pagination: { limit, offset, hasMore: page.hasMore },
    }).pipe(
      Effect.mapError(() => unavailable('DJ directory unavailable.')),
      Effect.flatMap(boundResult),
    )
  })

  const searchCreators = Effect.fn('PeopleRead.searchCreators')(function* (
    raw: typeof SearchCreatorsInput.Type,
  ) {
    yield* authorization.requireScopes(['creator:read'])

    const input = yield* Schema.decodeUnknownEffect(SearchCreatorsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const limit = input.limit ?? 20
    const offset = input.offset ?? 0

    const page = yield* users
      .searchCreatorCandidates({ query: input.query, limit, offset })
      .pipe(Effect.mapError(() => unavailable('Creator search unavailable.')))

    return yield* Schema.decodeUnknownEffect(SearchCreatorsResult)({
      endpoint,
      creators: page.data,
      pagination: { limit, offset, hasMore: page.hasMore },
    }).pipe(
      Effect.mapError(() => unavailable('Creator search unavailable.')),
      Effect.flatMap(boundResult),
    )
  })

  const getPublicProfileDetails = Effect.fn('PeopleRead.getPublicProfileDetails')(function* (
    raw: typeof PublicProfileDetailsInput.Type,
  ) {
    yield* authorization.requireScopes(['content:read'])

    const input = yield* Schema.decodeUnknownEffect(PublicProfileDetailsInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(invalid))

    const limit = input.limit ?? 10
    const offset = input.offset ?? 0

    const details = yield* profiles.getPublicProfileDetails(input.username, { limit, offset }).pipe(
      Effect.catchTags({
        DatabaseError: () => Effect.fail(unavailable('Public profile unavailable.')),
        NotFoundError: () => Effect.fail(notFound()),
      }),
    )

    return yield* Schema.decodeUnknownEffect(GetPublicProfileDetailsResult)({
      endpoint,
      profile: {
        kind: details.profile.kind,
        id: details.profile.id,
        name: details.profile.name,
        username: details.profile.username,
        image: details.profile.image,
        bio: details.profile.bio,
        createdAt: details.profile.createdAt.toISOString(),
        socialLinks: details.profile.socialLinks.map(({ platform, url, position }) => ({
          platform,
          url,
          position,
        })),
      },
      content: {
        mixes: details.profile.content.mixes.map(
          ({ id, title, slug, thumbnailUrl, type, showId }) => ({
            id,
            title,
            slug,
            thumbnailUrl,
            type,
            showId,
          }),
        ),
        shows: details.profile.content.shows.map(({ id, title, slug, thumbnailUrl }) => ({
          id,
          title,
          slug,
          thumbnailUrl,
        })),
        editorials: details.profile.content.editorials.map(
          ({ id, title, slug, thumbnailUrl, description, createdAt }) => ({
            id,
            title,
            slug,
            thumbnailUrl,
            description,
            createdAt: createdAt.toISOString(),
          }),
        ),
        tweets: details.profile.content.tweets.map(({ id, title, slug, createdAt }) => ({
          id,
          title,
          slug,
          createdAt: createdAt.toISOString(),
        })),
      },
      pagination: { limit, offset, hasMore: details.hasMore },
    }).pipe(
      Effect.mapError(() => unavailable('Public profile unavailable.')),
      Effect.flatMap(boundResult),
    )
  })

  return { listPublicDjs, searchCreators, getPublicProfileDetails }
})

export class PeopleReadService extends Context.Service<
  PeopleReadService,
  Effect.Success<typeof makePeopleRead>
>()('gbfm/mcp/PeopleReadService') {}

export const PeopleReadServiceLayer = Layer.effect(PeopleReadService, makePeopleRead).pipe(
  Layer.provide(McpAuthorizationLive),
)
