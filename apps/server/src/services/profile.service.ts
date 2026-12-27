import { and, asc, eq, inArray, ne, notInArray } from 'drizzle-orm'
import { Context, Effect, Layer } from 'effect'

import { audioVisibilityCondition, type AudioViewer } from '@/db/audio-visibility'
import { audioArtists, audioTable } from '@/db/audio.schema'
import {
  SOCIAL_LINK_PLATFORMS,
  type SocialLinkPlatform,
  userSocialLinks,
  user as userTable,
} from '@/db/auth.schema'
import { audioIdsForCreator, postIdsForCreator, showIdsForCreator } from '@/db/creator-membership'
import { Database } from '@/db/layer'
import { musicArtistsTable } from '@/db/music-entity.schema'
import { postsTable } from '@/db/post.schema'
import { showsTable } from '@/db/show.schema'
import { DatabaseError, getErrorMessage, NotFoundError } from '@/errors'

import { getArtistDjProfile, getArtistDjProfileMetadata } from './dj-artists'

function isSocialLinkPlatform(value: string): value is SocialLinkPlatform {
  return SOCIAL_LINK_PLATFORMS.some((platform) => platform === value)
}

export type PublicProfile = {
  id: string
  name: string
  username: string | null
  image: string | null
  bio: string | null
  socialLinks: Array<{
    platform: SocialLinkPlatform
    url: string
    position: number
  }>
  createdAt: Date
  content: {
    mixes: Array<{
      id: string
      title: string
      slug: string
      thumbnailUrl: string | null
      type: 'mix' | 'track' | 'misc'
      showId: string | null
      draft?: boolean
    }>
    shows: Array<{
      id: string
      title: string
      slug: string
      thumbnailUrl: string | null
    }>
    editorials: Array<{
      id: string
      title: string
      slug: string
      thumbnailUrl: string | null
      description: string | null
      createdAt: Date
    }>
    tweets: Array<{
      id: string
      title: string | null
      slug: string
      createdAt: Date
    }>
  }
}

/** Public identity metadata without media, social links or personalized content graphs. */
export type PublicProfileMetadata = Pick<
  PublicProfile,
  'id' | 'name' | 'username' | 'bio' | 'createdAt'
> & { readonly kind: 'user' | 'artist' }

export type PublicProfileDetails = {
  readonly kind: 'user' | 'artist'
  readonly id: string
  readonly name: string
  readonly username: string | null
  readonly image: string | null
  readonly bio: string | null
  readonly createdAt: Date
  readonly socialLinks: Array<{
    readonly platform: SocialLinkPlatform
    readonly url: string
    readonly position: number
  }>
  readonly content: {
    readonly mixes: Array<{
      readonly id: string
      readonly title: string
      readonly slug: string
      readonly thumbnailUrl: string | null
      readonly type: 'mix' | 'track' | 'misc'
      readonly showId: string | null
    }>
    readonly shows: Array<{
      readonly id: string
      readonly title: string
      readonly slug: string
      readonly thumbnailUrl: string | null
    }>
    readonly editorials: Array<{
      readonly id: string
      readonly title: string
      readonly slug: string
      readonly thumbnailUrl: string | null
      readonly description: string | null
      readonly createdAt: Date
    }>
    readonly tweets: Array<{
      readonly id: string
      readonly title: string | null
      readonly slug: string
      readonly createdAt: Date
    }>
  }
}

export type PublicProfileContentHasMore = {
  readonly socialLinks: boolean
  readonly mixes: boolean
  readonly shows: boolean
  readonly editorials: boolean
  readonly tweets: boolean
}

export type PublicProfileDetailsPage = {
  readonly profile: PublicProfileDetails
  readonly hasMore: PublicProfileContentHasMore
}

export interface ProfileService {
  /** Preserves user-first lookup, banned-user denial and the existing artist-DJ fallback. */
  readonly getPublicProfileMetadata: (
    username: string,
  ) => Effect.Effect<PublicProfileMetadata, DatabaseError | NotFoundError>
  readonly getPublicProfile: (
    username: string,
    viewer?: AudioViewer,
  ) => Effect.Effect<PublicProfile, DatabaseError | NotFoundError>
  readonly getPublicProfileDetails: (
    username: string,
    options: { readonly limit: number; readonly offset: number },
  ) => Effect.Effect<PublicProfileDetailsPage, DatabaseError | NotFoundError>
}

export const ProfileService = Context.Service<ProfileService>('ProfileService')

const findPublicProfileUser = Effect.fn('profile.findPublicUser')(function* (username: string) {
  const db = yield* Database

  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          id: userTable.id,
          name: userTable.name,
          username: userTable.username,
          image: userTable.image,
          bio: userTable.bio,
          createdAt: userTable.createdAt,
          banned: userTable.banned,
        })
        .from(userTable)
        .where(eq(userTable.username, username))
        .limit(1),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to get public profile user: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'user',
      }),
  })

  return rows[0]
})

const publicUserMixWhere = (db: Database['Service'], userId: string, viewer?: AudioViewer) =>
  and(
    audioIdsForCreator(db, userId),
    audioVisibilityCondition(db, viewer),
    notInArray(audioTable.id, db.select({ id: audioArtists.audioId }).from(audioArtists)),
  )

const publicUserShowWhere = (db: Database['Service'], userId: string) =>
  and(showIdsForCreator(db, userId), eq(showsTable.draft, false))

const publicUserPostWhere = (db: Database['Service'], userId: string) =>
  and(postIdsForCreator(db, userId), eq(postsTable.draft, false))

const toPublicSocialLinks = (
  links: ReadonlyArray<{ platform: string; url: string; position: number }>,
) =>
  links.flatMap((link) =>
    isSocialLinkPlatform(link.platform)
      ? [{ platform: link.platform, url: link.url, position: link.position }]
      : [],
  )

const getPublicProfileMetadata = Effect.fn('profile.getPublicMetadata')(function* (
  username: string,
) {
  const row = yield* findPublicProfileUser(username)

  if (!row) return yield* getArtistDjProfileMetadata(username)

  if (row.banned)
    return yield* new NotFoundError({
      message: 'Profile not found',
      resource: 'profile',
      id: username,
    })

  return {
    kind: 'user' as const,
    id: row.id,
    name: row.name,
    username: row.username,
    bio: row.bio,
    createdAt: row.createdAt,
  }
})

export const getPublicProfileEffect = (username: string, viewer?: AudioViewer) =>
  Effect.gen(function* () {
    const db = yield* Database

    const foundUser = yield* findPublicProfileUser(username).pipe(
      Effect.withSpan('profile.getPublic.user'),
    )

    if (!foundUser) return yield* getArtistDjProfile(username, viewer)

    if (foundUser.banned) {
      return yield* new NotFoundError({
        message: 'User not found',
        resource: 'user',
        id: username,
      })
    }

    const socialLinks = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            platform: userSocialLinks.platform,
            url: userSocialLinks.url,
            position: userSocialLinks.position,
          })
          .from(userSocialLinks)
          .where(eq(userSocialLinks.userId, foundUser.id))
          .orderBy(asc(userSocialLinks.position)),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user social links: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'user_social_links',
        }),
    }).pipe(Effect.withSpan('profile.getPublic.socialLinks'))

    const userMixes = yield* Effect.tryPromise({
      try: () =>
        db.query.audioTable.findMany({
          columns: {
            id: true,
            title: true,
            slug: true,
            thumbnailUrl: true,
            type: true,
            showId: true,
            draft: true,
          },
          with: {
            show: {
              columns: { thumbnailUrl: true },
            },
          },
          where: publicUserMixWhere(db, foundUser.id, viewer),
          orderBy: asc(audioTable.createdAt),
        }),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user mixes: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'audio',
        }),
    }).pipe(
      Effect.map((rows) =>
        rows.map(({ show, ...row }) => ({
          ...row,
          thumbnailUrl: row.thumbnailUrl ?? show?.thumbnailUrl ?? null,
        })),
      ),
      Effect.withSpan('profile.getPublic.mixes'),
    )

    const userShows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: showsTable.id,
            title: showsTable.title,
            slug: showsTable.slug,
            thumbnailUrl: showsTable.thumbnailUrl,
          })
          .from(showsTable)
          .where(publicUserShowWhere(db, foundUser.id))
          .orderBy(showsTable.createdAt),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user shows: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'shows',
        }),
    }).pipe(Effect.withSpan('profile.getPublic.shows'))

    const userPosts = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: postsTable.id,
            title: postsTable.title,
            slug: postsTable.slug,
            thumbnailUrl: postsTable.thumbnailUrl,
            description: postsTable.description,
            type: postsTable.type,
            createdAt: postsTable.createdAt,
          })
          .from(postsTable)
          .where(publicUserPostWhere(db, foundUser.id))
          .orderBy(postsTable.createdAt),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get user posts: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'posts',
        }),
    }).pipe(Effect.withSpan('profile.getPublic.posts'))

    const editorials = userPosts
      .filter((p): p is typeof p & { title: string } => Boolean(p.type === 'post' && p.title))
      .map(({ type: _type, ...rest }) => rest)

    const tweets = userPosts
      .filter((p) => p.type === 'micro')
      .map(
        ({ type: _type, thumbnailUrl: _thumbnailUrl, description: _description, ...rest }) => rest,
      )

    return {
      id: foundUser.id,
      name: foundUser.name,
      username: foundUser.username,
      image: foundUser.image,
      bio: foundUser.bio,
      socialLinks: toPublicSocialLinks(socialLinks),
      createdAt: foundUser.createdAt,
      content: {
        mixes: userMixes,
        shows: userShows,
        editorials,
        tweets,
      },
    }
  })

const getPublicProfileDetailsEffect = Effect.fn('profile.getPublicDetails')(function* (
  username: string,
  limit: number,
  offset: number,
) {
  const db = yield* Database
  const readLimit = limit + 1

  const foundUser = yield* findPublicProfileUser(username)

  if (foundUser?.banned) {
    return yield* new NotFoundError({
      message: 'Profile not found',
      resource: 'profile',
      id: username,
    })
  }

  if (!foundUser) {
    const artist = yield* getArtistDjProfileMetadata(username)

    const imageRows = yield* Effect.tryPromise({
      try: () =>
        db
          .select({ imageUrl: musicArtistsTable.imageUrl })
          .from(musicArtistsTable)
          .where(eq(musicArtistsTable.id, artist.id))
          .limit(1),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get artist profile image: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'music_artists',
        }),
    })

    const mixes = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: audioTable.id,
            title: audioTable.title,
            slug: audioTable.slug,
            thumbnailUrl: audioTable.thumbnailUrl,
            type: audioTable.type,
            showId: showsTable.id,
            showThumbnailUrl: showsTable.thumbnailUrl,
          })
          .from(audioArtists)
          .innerJoin(audioTable, eq(audioTable.id, audioArtists.audioId))
          .leftJoin(
            showsTable,
            and(eq(showsTable.id, audioTable.showId), eq(showsTable.draft, false)),
          )
          .where(
            and(
              eq(audioArtists.artistId, artist.id),
              eq(audioTable.type, 'mix'),
              eq(audioTable.draft, false),
            ),
          )
          .orderBy(asc(audioTable.createdAt), asc(audioTable.id))
          .limit(readLimit)
          .offset(offset),
      catch: (error) =>
        new DatabaseError({
          message: `Failed to get artist profile mixes: ${getErrorMessage(error)}`,
          operation: 'select',
          table: 'audio_artists',
        }),
    })

    const artistKind: PublicProfileDetails['kind'] = 'artist'

    return {
      profile: {
        kind: artistKind,
        id: artist.id,
        name: artist.name,
        username: artist.username,
        image: imageRows[0]?.imageUrl ?? null,
        bio: artist.bio,
        createdAt: artist.createdAt,
        socialLinks: [],
        content: {
          mixes: mixes.slice(0, limit).map(({ showThumbnailUrl, ...mix }) => ({
            ...mix,
            thumbnailUrl: mix.thumbnailUrl ?? showThumbnailUrl ?? null,
          })),
          shows: [],
          editorials: [],
          tweets: [],
        },
      },
      hasMore: {
        socialLinks: false,
        mixes: mixes.length > limit,
        shows: false,
        editorials: false,
        tweets: false,
      },
    }
  }

  const socialLinkRows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          platform: userSocialLinks.platform,
          url: userSocialLinks.url,
          position: userSocialLinks.position,
        })
        .from(userSocialLinks)
        .where(
          and(
            eq(userSocialLinks.userId, foundUser.id),
            inArray(userSocialLinks.platform, SOCIAL_LINK_PLATFORMS),
          ),
        )
        .orderBy(asc(userSocialLinks.position))
        .limit(51),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to get profile social links: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'user_social_links',
      }),
  })

  const socialLinks = toPublicSocialLinks(socialLinkRows.slice(0, 50))

  const mixes = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          id: audioTable.id,
          title: audioTable.title,
          slug: audioTable.slug,
          thumbnailUrl: audioTable.thumbnailUrl,
          type: audioTable.type,
          showId: showsTable.id,
          showThumbnailUrl: showsTable.thumbnailUrl,
        })
        .from(audioTable)
        .leftJoin(
          showsTable,
          and(eq(showsTable.id, audioTable.showId), eq(showsTable.draft, false)),
        )
        .where(publicUserMixWhere(db, foundUser.id))
        .orderBy(asc(audioTable.createdAt), asc(audioTable.id))
        .limit(readLimit)
        .offset(offset),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to get profile mixes: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'audio',
      }),
  })

  const shows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          id: showsTable.id,
          title: showsTable.title,
          slug: showsTable.slug,
          thumbnailUrl: showsTable.thumbnailUrl,
        })
        .from(showsTable)
        .where(publicUserShowWhere(db, foundUser.id))
        .orderBy(asc(showsTable.createdAt), asc(showsTable.id))
        .limit(readLimit)
        .offset(offset),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to get profile shows: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'shows',
      }),
  })

  const editorials = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          id: postsTable.id,
          title: postsTable.title,
          slug: postsTable.slug,
          thumbnailUrl: postsTable.thumbnailUrl,
          description: postsTable.description,
          createdAt: postsTable.createdAt,
        })
        .from(postsTable)
        .where(
          and(
            publicUserPostWhere(db, foundUser.id),
            eq(postsTable.type, 'post'),
            ne(postsTable.title, ''),
          ),
        )
        .orderBy(asc(postsTable.createdAt), asc(postsTable.id))
        .limit(readLimit)
        .offset(offset),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to get profile editorials: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'posts',
      }),
  })

  const tweets = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          id: postsTable.id,
          title: postsTable.title,
          slug: postsTable.slug,
          createdAt: postsTable.createdAt,
        })
        .from(postsTable)
        .where(and(publicUserPostWhere(db, foundUser.id), eq(postsTable.type, 'micro')))
        .orderBy(asc(postsTable.createdAt), asc(postsTable.id))
        .limit(readLimit)
        .offset(offset),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to get profile tweets: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'posts',
      }),
  })

  const userKind: PublicProfileDetails['kind'] = 'user'

  return {
    profile: {
      kind: userKind,
      id: foundUser.id,
      name: foundUser.name,
      username: foundUser.username,
      image: foundUser.image,
      bio: foundUser.bio,
      createdAt: foundUser.createdAt,
      socialLinks,
      content: {
        mixes: mixes.slice(0, limit).map(({ showThumbnailUrl, ...mix }) => ({
          ...mix,
          thumbnailUrl: mix.thumbnailUrl ?? showThumbnailUrl ?? null,
        })),
        shows: shows.slice(0, limit),
        editorials: editorials
          .slice(0, limit)
          .flatMap((editorial) =>
            editorial.title === null ? [] : [{ ...editorial, title: editorial.title }],
          ),
        tweets: tweets.slice(0, limit),
      },
    },
    hasMore: {
      socialLinks: socialLinkRows.length > 50,
      mixes: mixes.length > limit,
      shows: shows.length > limit,
      editorials: editorials.length > limit,
      tweets: tweets.length > limit,
    },
  }
})

export const ProfileServiceLayer = Layer.effect(
  ProfileService,
  Effect.gen(function* () {
    const db = yield* Database

    return {
      getPublicProfileMetadata: (username) =>
        getPublicProfileMetadata(username).pipe(Effect.provideService(Database, db)),
      getPublicProfile: (username, viewer) =>
        getPublicProfileEffect(username, viewer).pipe(
          Effect.provideService(Database, db),
          Effect.withSpan('profile.getPublic'),
        ),
      getPublicProfileDetails: (username, options) =>
        getPublicProfileDetailsEffect(username, options.limit, options.offset).pipe(
          Effect.provideService(Database, db),
        ),
    }
  }),
)
