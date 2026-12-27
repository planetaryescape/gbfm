import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Context, Effect, Layer, Match, Schema } from 'effect'

import type { SelectAuthorEmailPreferences } from '@/db/email.schema'
import type {
  DatabaseError,
  NotFoundError,
  S3Error,
  UnauthorizedError,
  ValidationError,
} from '@/errors'
import { ConfigService } from '@/services/config.service'
import { makeMediaPublication } from '@/services/media-publication'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { UserService } from '@/services/user.service'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import {
  MyEmailPreferencesResult,
  MyProfileResult,
  MySocialLinksResult,
  ReplaceMySocialLinksInput,
  UpdateMyEmailPreferencesInput,
  UpdateMyProfileInput,
} from './contracts'

const readScopes: ReadonlyArray<McpScope> = ['profile:read']

const writeScopes: ReadonlyArray<McpScope> = ['profile:write']

const unavailable = (message = 'Profile service unavailable.') =>
  new McpToolError({ code: 'unavailable', message })

const invalid = (message = 'Invalid profile input.') =>
  new McpToolError({ code: 'invalid_input', message: message })

const denied = () => new McpToolError({ code: 'access_denied', message: 'Profile access denied.' })

const notFound = () => new McpToolError({ code: 'not_found', message: 'Profile not found.' })

const mapServiceError = (
  error: DatabaseError | NotFoundError | ValidationError | UnauthorizedError | S3Error,
) =>
  Match.value(error).pipe(
    Match.tag('NotFoundError', () => notFound()),
    Match.tag('ValidationError', () => invalid()),
    Match.tag('UnauthorizedError', () => denied()),
    Match.tag('S3Error', () =>
      unavailable('Profile media update unavailable. Retry identical input.'),
    ),
    Match.tag('DatabaseError', () =>
      unavailable('Profile service unavailable. Retry identical input.'),
    ),
    Match.exhaustive,
  )

const mapPublicationError = (error: UnauthorizedError | ValidationError | S3Error) =>
  Match.value(error).pipe(
    Match.tag('UnauthorizedError', () => denied()),
    Match.tag('ValidationError', () => invalid('Invalid or unauthorized profile image.')),
    Match.tag('S3Error', () =>
      unavailable('Profile media update unavailable. Retry identical input.'),
    ),
    Match.exhaustive,
  )

const make = Effect.gen(function* () {
  const authorization = yield* McpAuthorization
  const users = yield* UserService
  const config = yield* ConfigService
  const store = yield* ObjectStoreClient
  const mcpConfig = yield* EditorialMcpConfig

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(mcpConfig).pipe(
    Effect.mapError(() => unavailable()),
  )

  const media = makeMediaPublication(config, store)

  const authorize = (scopes: ReadonlyArray<McpScope>) =>
    authorization
      .requireScopes(scopes)
      .pipe(
        Effect.mapError((error) =>
          error.code === 'access_denied'
            ? denied()
            : unavailable('Profile authorization unavailable.'),
        ),
      )

  const readProfile = Effect.fn('ProfileMcp.readProfile')(function* (userId: string) {
    const profile = yield* users.getUserById(userId).pipe(Effect.mapError(mapServiceError))
    const links = yield* users.getUserSocialLinks(userId).pipe(Effect.mapError(mapServiceError))

    return yield* Schema.decodeUnknownEffect(MyProfileResult)({
      endpoint,
      profile: {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        emailVerified: profile.emailVerified,
        image: profile.image,
        username: profile.username,
        bio: profile.bio,
        avatarUrl: profile.image,
        verified: profile.emailVerified,
        socialLinks: links.map((link) => ({
          platform: link.platform,
          url: link.url,
          position: link.position,
        })),
      },
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const getMyProfile = Effect.fn('ProfileMcp.getMyProfile')(function* () {
    const actor = yield* authorize(readScopes)

    return yield* readProfile(actor.userId)
  })

  const updateMyProfile = Effect.fn('ProfileMcp.updateMyProfile')(function* (
    raw: typeof UpdateMyProfileInput.Type,
  ) {
    const actor = yield* authorize(writeScopes)

    const input = yield* Schema.decodeUnknownEffect(UpdateMyProfileInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const update: Parameters<UserService['updateUserProfile']>[1] = {}

    if (input.username !== undefined) update.username = input.username

    if (input.bio !== undefined) update.bio = input.bio

    let publish: Effect.Effect<void, S3Error> | undefined

    if (input.image !== undefined) {
      const prepared = yield* media(
        { image: input.image },
        { userId: actor.userId, userRole: actor.role, credential: undefined },
      ).pipe(Effect.mapError(mapPublicationError))

      update.image = prepared.data.image ?? input.image
      publish = prepared.publish
    }

    yield* users.updateUserProfile(actor.userId, update).pipe(Effect.mapError(mapServiceError))

    if (publish)
      yield* publish.pipe(
        Effect.asVoid,
        Effect.catchTag('S3Error', () =>
          Effect.fail(unavailable('Profile media update unavailable. Retry identical input.')),
        ),
      )

    return yield* readProfile(actor.userId)
  })

  const getMySocialLinks = Effect.fn('ProfileMcp.getMySocialLinks')(function* () {
    const actor = yield* authorize(readScopes)

    const links = yield* users
      .getUserSocialLinks(actor.userId)
      .pipe(Effect.mapError(mapServiceError))

    return yield* Schema.decodeUnknownEffect(MySocialLinksResult)({
      endpoint,
      socialLinks: links.map((link) => ({
        platform: link.platform,
        url: link.url,
        position: link.position,
      })),
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const replaceMySocialLinks = Effect.fn('ProfileMcp.replaceMySocialLinks')(function* (
    raw: typeof ReplaceMySocialLinksInput.Type,
  ) {
    const actor = yield* authorize(writeScopes)

    const input = yield* Schema.decodeUnknownEffect(ReplaceMySocialLinksInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const links = yield* users
      .replaceUserSocialLinks(
        actor.userId,
        input.links.map((link) => ({
          platform: link.platform,
          url: link.url,
          position: link.position,
        })),
      )
      .pipe(Effect.mapError(mapServiceError))

    return yield* Schema.decodeUnknownEffect(MySocialLinksResult)({
      endpoint,
      socialLinks: links.map((link) => ({
        platform: link.platform,
        url: link.url,
        position: link.position,
      })),
    }).pipe(Effect.mapError(() => unavailable()))
  })

  const readEmailPreferences = (preferences: SelectAuthorEmailPreferences) =>
    Schema.decodeUnknownEffect(MyEmailPreferencesResult)({
      endpoint,
      preferences: {
        mixReleaseEnabled: preferences.mixReleaseEnabled,
        promotionalEnabled: preferences.promotionalEnabled,
        systemEnabled: preferences.systemEnabled,
        globalUnsubscribe: preferences.globalUnsubscribe,
        createdAt: preferences.createdAt.toISOString(),
        updatedAt: preferences.updatedAt.toISOString(),
      },
    }).pipe(Effect.mapError(() => unavailable()))

  const getMyEmailPreferences = Effect.fn('ProfileMcp.getMyEmailPreferences')(function* () {
    const actor = yield* authorize(readScopes)

    const preferences = yield* users
      .getUserEmailPreferences(actor.userId)
      .pipe(Effect.mapError(mapServiceError))

    return yield* readEmailPreferences(preferences)
  })

  const updateMyEmailPreferences = Effect.fn('ProfileMcp.updateMyEmailPreferences')(function* (
    raw: typeof UpdateMyEmailPreferencesInput.Type,
  ) {
    const actor = yield* authorize(writeScopes)

    const input = yield* Schema.decodeUnknownEffect(UpdateMyEmailPreferencesInput, {
      onExcessProperty: 'error',
    })(raw).pipe(Effect.mapError(() => invalid()))

    const preferences = yield* users
      .updateUserEmailPreferences(actor.userId, input)
      .pipe(Effect.mapError(mapServiceError))

    return yield* readEmailPreferences(preferences)
  })

  return {
    getMyProfile,
    updateMyProfile,
    getMySocialLinks,
    replaceMySocialLinks,
    getMyEmailPreferences,
    updateMyEmailPreferences,
  }
})

export class ProfileMcpService extends Context.Service<
  ProfileMcpService,
  Effect.Success<typeof make>
>()('gbfm/mcp/Profile') {}

export const ProfileMcpServiceLayer = Layer.effect(ProfileMcpService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
