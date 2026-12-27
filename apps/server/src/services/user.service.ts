import { and, asc, eq, like, or, sql } from 'drizzle-orm'
import { Context, Effect, Layer, Schema } from 'effect'

import {
  SOCIAL_LINK_PLATFORMS,
  type SocialLinkPlatform,
  userSocialLinks,
  user as userTable,
} from '@/db/auth.schema'
import type { InsertAuthorEmailPreferences, SelectAuthorEmailPreferences } from '@/db/email.schema'
import { Database } from '@/db/layer'
import { DatabaseError, getErrorMessage, NotFoundError } from '@/errors'
import {
  getOrCreateEmailPreferencesByUserId,
  updateEmailPreferences as updateEmailPreferencesRepo,
} from '@/repositories/email-preferences.repository'

function isSocialLinkPlatform(value: string): value is SocialLinkPlatform {
  return SOCIAL_LINK_PLATFORMS.some((platform) => platform === value)
}

const PublicDjRow = Schema.Struct({
  kind: Schema.Literals(['user', 'artist']),
  id: Schema.String,
  name: Schema.String,
  username: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  bio: Schema.NullOr(Schema.String),
  mixCount: Schema.Int,
})

export type PublicDjDirectoryEntry = typeof PublicDjRow.Type

export type CreatorSearchCandidate = {
  readonly userId: string
  readonly displayName: string
  readonly username: string | null
  readonly image: string | null
}

// Service interface
export interface UserService {
  readonly getUserById: (userId: string) => Effect.Effect<
    {
      id: string
      name: string
      email: string
      emailVerified: boolean
      image: string | null
      username: string | null
      bio: string | null
      role: string
      banned: boolean
      banReason: string | null
      banExpires: Date | null
      createdAt: Date
      updatedAt: Date
    },
    DatabaseError | NotFoundError
  >

  readonly searchUsers: (query: string) => Effect.Effect<
    Array<{
      id: string
      name: string
      username: string | null
      image: string | null
    }>,
    DatabaseError
  >

  readonly updateUserProfile: (
    userId: string,
    data: {
      email?: string
      image?: string | null
      username?: string
      bio?: string | null
    },
  ) => Effect.Effect<
    {
      id: string
      name: string
      email: string
      emailVerified: boolean
      image: string | null
      username: string | null
      bio: string | null
      role: string
      banned: boolean
      banReason: string | null
      banExpires: Date | null
      createdAt: Date
      updatedAt: Date
    },
    DatabaseError | NotFoundError
  >

  readonly getUserSocialLinks: (userId: string) => Effect.Effect<
    Array<{
      platform: SocialLinkPlatform
      url: string
      position: number
    }>,
    DatabaseError | NotFoundError
  >

  readonly replaceUserSocialLinks: (
    userId: string,
    links: Array<{
      platform: SocialLinkPlatform
      url: string
      position: number
    }>,
  ) => Effect.Effect<
    Array<{
      platform: SocialLinkPlatform
      url: string
      position: number
    }>,
    DatabaseError | NotFoundError
  >

  // oxlint-disable-next-line effecttsgo/lazy-effect -- Existing callers use the zero-argument service method contract.
  readonly listDjs: () => Effect.Effect<
    Array<{
      id: string
      name: string
      username: string | null
      image: string | null
      bio: string | null
      mixCount: number
    }>,
    DatabaseError
  >

  readonly listDjsPage: (options: {
    readonly limit: number
    readonly offset: number
  }) => Effect.Effect<
    {
      readonly data: Array<PublicDjDirectoryEntry>
      readonly hasMore: boolean
    },
    DatabaseError
  >

  readonly searchCreatorCandidates: (options: {
    readonly query: string
    readonly limit: number
    readonly offset: number
  }) => Effect.Effect<
    {
      readonly data: Array<CreatorSearchCandidate>
      readonly hasMore: boolean
    },
    DatabaseError
  >

  readonly getUserEmailPreferences: (
    userId: string,
  ) => Effect.Effect<SelectAuthorEmailPreferences, DatabaseError>

  readonly updateUserEmailPreferences: (
    userId: string,
    preferences: Partial<InsertAuthorEmailPreferences>,
  ) => Effect.Effect<SelectAuthorEmailPreferences, DatabaseError>
}

// Service tag for dependency injection
export const UserService = Context.Service<UserService>('UserService')

// Core service logic - pure Effects with no service dependencies
const getUserByIdEffect = (userId: string) =>
  Effect.gen(function* () {
    const db = yield* Database

    const userRecords = yield* Effect.tryPromise({
      try: () => db.select().from(userTable).where(eq(userTable.id, userId)).limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'user',
        }),
    })

    const user = userRecords[0]

    if (!user) {
      return yield* new NotFoundError({
        message: 'User not found',
        resource: 'user',
        id: userId,
      })
    }

    return user
  })

const updateUserProfileEffect = (
  userId: string,
  data: {
    email?: string
    image?: string | null
    username?: string
    bio?: string | null
  },
) =>
  Effect.gen(function* () {
    const db = yield* Database
    // Check if user exists
    yield* getUserByIdEffect(userId)

    // Update user profile
    const updatedRecords = yield* Effect.tryPromise({
      try: () => db.update(userTable).set(data).where(eq(userTable.id, userId)).returning(),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to update user profile: ${getErrorMessage(error)}`,
          operation: 'update',
          table: 'user',
        }),
    })

    const user = updatedRecords[0]

    if (!user) {
      return yield* new NotFoundError({
        message: 'User not found',
        resource: 'user',
        id: userId,
      })
    }

    return user
  })

const searchUsersEffect = (query: string) =>
  Effect.gen(function* () {
    const db = yield* Database
    const searchPattern = `%${query}%`

    const users = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: userTable.id,
            name: userTable.name,
            username: userTable.username,
            image: userTable.image,
          })
          .from(userTable)
          .where(
            or(
              like(sql`lower(${userTable.name})`, searchPattern.toLowerCase()),
              like(sql`lower(${userTable.username})`, searchPattern.toLowerCase()),
            ),
          )
          .limit(10),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to search users: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'user',
        }),
    })

    return users
  })

const getUserEmailPreferencesEffect = (userId: string) =>
  Effect.gen(function* () {
    const db = yield* Database

    return yield* Effect.tryPromise({
      try: () => getOrCreateEmailPreferencesByUserId(userId, db),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user email preferences: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'user_email_preferences',
        }),
    })
  })

const getUserSocialLinksEffect = (userId: string) =>
  Effect.gen(function* () {
    const db = yield* Database
    yield* getUserByIdEffect(userId)

    const links = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            platform: userSocialLinks.platform,
            url: userSocialLinks.url,
            position: userSocialLinks.position,
          })
          .from(userSocialLinks)
          .where(eq(userSocialLinks.userId, userId))
          .orderBy(asc(userSocialLinks.position)),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user social links: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'user_social_links',
        }),
    })

    return links.flatMap((link) =>
      isSocialLinkPlatform(link.platform)
        ? [{ platform: link.platform, url: link.url, position: link.position }]
        : [],
    )
  })

const replaceUserSocialLinksEffect = (
  userId: string,
  links: Array<{
    platform: SocialLinkPlatform
    url: string
    position: number
  }>,
) =>
  Effect.gen(function* () {
    const db = yield* Database
    yield* getUserByIdEffect(userId)

    const updatedLinks = yield* Effect.tryPromise({
      try: async () => {
        await db.batch([
          db.delete(userSocialLinks).where(eq(userSocialLinks.userId, userId)),
          ...(links.length > 0
            ? [
                db.insert(userSocialLinks).values(
                  links.map((link) => ({
                    userId,
                    platform: link.platform,
                    url: link.url,
                    position: link.position,
                  })),
                ),
              ]
            : []),
        ])

        return db
          .select({
            platform: userSocialLinks.platform,
            url: userSocialLinks.url,
            position: userSocialLinks.position,
          })
          .from(userSocialLinks)
          .where(eq(userSocialLinks.userId, userId))
          .orderBy(asc(userSocialLinks.position))
      },
      catch: (error) =>
        new DatabaseError({
          message: `Failed to replace user social links: ${getErrorMessage(error)}`,
          operation: 'update',
          table: 'user_social_links',
        }),
    })

    return updatedLinks.flatMap((link) =>
      isSocialLinkPlatform(link.platform)
        ? [{ platform: link.platform, url: link.url, position: link.position }]
        : [],
    )
  })

const publicDjDirectoryQuery = (page?: { readonly limit: number; readonly offset: number }) => {
  const paging = page ? sql`LIMIT ${page.limit + 1} OFFSET ${page.offset}` : sql``

  return sql`
    SELECT * FROM (
      SELECT
        'user' AS "kind",
        u.id AS "id",
        u.name AS "name",
        u.username AS "username",
        u.image AS "image",
        u.bio AS "bio",
        COUNT(a.id) AS "mixCount"
      FROM user u
      INNER JOIN audio_creators c ON c.creatorId = u.id
      INNER JOIN audio a ON a.id = c.audioId
      WHERE u.banned = 0
        AND a.draft = 0
        AND NOT EXISTS (
          SELECT 1 FROM audio_artists aa WHERE aa.audio_id = a.id
        )
      GROUP BY u.id, u.name, u.username, u.image, u.bio
      UNION ALL
      SELECT
        'artist' AS "kind",
        ma.id AS "id",
        ma.name AS "name",
        ma.slug AS "username",
        ma.imageUrl AS "image",
        ma.bio AS "bio",
        COUNT(a.id) AS "mixCount"
      FROM music_artists ma
      LEFT JOIN audio_artists aa ON aa.artist_id = ma.id
      LEFT JOIN audio a
        ON a.id = aa.audio_id AND a.draft = 0 AND a.type = 'mix'
      WHERE ma.publishedAt IS NOT NULL
        AND EXISTS (
          SELECT 1
          FROM audio_artists dx
          INNER JOIN audio da ON da.id = dx.audio_id
          WHERE dx.artist_id = ma.id AND da.type = 'mix'
        )
        AND NOT EXISTS (
          SELECT 1
          FROM user ux
          INNER JOIN audio_creators cx ON cx.creatorId = ux.id
          INNER JOIN audio ax ON ax.id = cx.audioId
          WHERE ux.username = ma.slug
            AND ux.banned = 0
            AND ax.draft = 0
            AND NOT EXISTS (
              SELECT 1 FROM audio_artists aax WHERE aax.audio_id = ax.id
            )
        )
      GROUP BY ma.id, ma.name, ma.slug, ma.imageUrl, ma.bio
    ) AS d
    ORDER BY
      "mixCount" DESC,
      "name" ASC,
      CASE WHEN "kind" = 'user' THEN 0 ELSE 1 END ASC,
      "id" ASC
    ${paging}
  `
}

const readPublicDjDirectory = Effect.fn('user.readPublicDjDirectory')(function* (page?: {
  readonly limit: number
  readonly offset: number
}) {
  const db = yield* Database

  const rows = yield* Effect.tryPromise({
    try: () => db.all(publicDjDirectoryQuery(page)),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to list DJ directory: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'user',
      }),
  })

  return yield* Schema.decodeUnknownEffect(Schema.Array(PublicDjRow))(rows).pipe(
    Effect.mapError(
      (error) =>
        new DatabaseError({
          message: `Failed to decode DJ directory: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'user',
        }),
    ),
  )
})

const listDjsEffect = () =>
  Effect.gen(function* () {
    const rows = yield* readPublicDjDirectory()

    return rows
      .map(({ kind: _kind, ...entry }) => entry)
      .toSorted(
        (left, right) => right.mixCount - left.mixCount || left.name.localeCompare(right.name),
      )
  })

const listDjsPageEffect = Effect.fn('user.listDjsPage')(function* (limit: number, offset: number) {
  const rows = yield* readPublicDjDirectory({ limit, offset })

  return { data: rows.slice(0, limit), hasMore: rows.length > limit }
})

const searchCreatorCandidatesEffect = Effect.fn('user.searchCreatorCandidates')(function* (
  query: string,
  limit: number,
  offset: number,
) {
  const db = yield* Database
  const needle = query.toLowerCase()

  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          userId: userTable.id,
          displayName: userTable.name,
          username: userTable.username,
          image: userTable.image,
        })
        .from(userTable)
        .where(
          and(
            eq(userTable.banned, false),
            or(
              sql`instr(lower(${userTable.name}), ${needle}) > 0`,
              sql`instr(lower(coalesce(${userTable.username}, '')), ${needle}) > 0`,
            ),
          ),
        )
        .orderBy(
          asc(sql`lower(${userTable.name})`),
          asc(sql`lower(coalesce(${userTable.username}, ''))`),
          asc(userTable.id),
        )
        .limit(limit + 1)
        .offset(offset),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to search creator candidates: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'user',
      }),
  })

  return { data: rows.slice(0, limit), hasMore: rows.length > limit }
})

const updateUserEmailPreferencesEffect = (
  userId: string,
  preferences: Partial<InsertAuthorEmailPreferences>,
) =>
  Effect.gen(function* () {
    const db = yield* Database

    const result = yield* Effect.tryPromise({
      try: () => updateEmailPreferencesRepo(userId, preferences, db),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to update user email preferences: ${getErrorMessage(error)}`,
          operation: 'update',
          table: 'user_email_preferences',
        }),
    })

    if (!result) {
      return yield* new DatabaseError({
        message: 'Failed to update email preferences - no rows affected',
        operation: 'update',
        table: 'user_email_preferences',
      })
    }

    return result
  })

// Implementation - simple layer that provides access to the Effects
export const UserServiceLayer = Layer.effect(
  UserService,
  Effect.gen(function* () {
    const db = yield* Database
    const provideDb = Effect.provideService(Database, db)

    return {
      getUserById: (userId) =>
        provideDb(getUserByIdEffect(userId)).pipe(Effect.withSpan('user.getById')),
      searchUsers: (query) =>
        provideDb(searchUsersEffect(query)).pipe(
          Effect.withSpan('user.searchUsers', { attributes: { queryLength: query.length } }),
        ),
      updateUserProfile: (userId, data) =>
        provideDb(updateUserProfileEffect(userId, data)).pipe(
          Effect.withSpan('user.updateProfile'),
        ),
      getUserSocialLinks: (userId) =>
        provideDb(getUserSocialLinksEffect(userId)).pipe(Effect.withSpan('user.getSocialLinks')),
      replaceUserSocialLinks: (userId, links) =>
        provideDb(replaceUserSocialLinksEffect(userId, links)).pipe(
          Effect.withSpan('user.replaceSocialLinks'),
        ),
      listDjs: () => provideDb(listDjsEffect()).pipe(Effect.withSpan('user.listDjs')),
      listDjsPage: ({ limit, offset }) => provideDb(listDjsPageEffect(limit, offset)),
      searchCreatorCandidates: ({ query, limit, offset }) =>
        provideDb(searchCreatorCandidatesEffect(query, limit, offset)),
      getUserEmailPreferences: (userId) =>
        provideDb(getUserEmailPreferencesEffect(userId)).pipe(
          Effect.withSpan('user.getEmailPreferences'),
        ),
      updateUserEmailPreferences: (userId, preferences) =>
        provideDb(updateUserEmailPreferencesEffect(userId, preferences)).pipe(
          Effect.withSpan('user.updateEmailPreferences'),
        ),
    }
  }),
)
