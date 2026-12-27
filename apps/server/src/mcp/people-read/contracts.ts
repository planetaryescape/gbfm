import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

const ListLimit = Schema.optionalKey(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })),
)

const ProfileLimit = Schema.optionalKey(
  Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 25 })),
)

const ListOffset = Schema.optionalKey(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 })),
)

export const PeoplePageInput = Schema.Struct({
  limit: ListLimit,
  offset: ListOffset,
})

export const SearchCreatorsInput = Schema.Struct({
  query: Schema.NonEmptyString.check(
    Schema.isMaxLength(100),
    Schema.makeFilter((value) => value.trim().length > 0),
  ),
  limit: ListLimit,
  offset: ListOffset,
})

export const PublicProfileDetailsInput = Schema.Struct({
  username: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  limit: ProfileLimit,
  offset: ListOffset,
})

export const PeoplePagination = Schema.Struct({
  limit: Schema.Int,
  offset: Schema.Int,
  hasMore: Schema.Boolean,
})

export const PublicDj = Schema.Struct({
  kind: Schema.Literals(['user', 'artist']),
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  name: Schema.String,
  username: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  bio: Schema.NullOr(Schema.String),
  mixCount: Schema.Int,
})

export const ListPublicDjsResult = Schema.Struct({
  endpoint: EndpointIdentity,
  djs: Schema.Array(PublicDj),
  pagination: PeoplePagination,
})

export const CreatorCandidate = Schema.Struct({
  userId: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  displayName: Schema.String,
  username: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
})

export const SearchCreatorsResult = Schema.Struct({
  endpoint: EndpointIdentity,
  creators: Schema.Array(CreatorCandidate),
  pagination: PeoplePagination,
})

const SocialLinkPlatform = Schema.Literals([
  'bandcamp',
  'substack',
  'soundcloud',
  'instagram',
  'twitter',
  'tiktok',
])

export const PublicProfileSocialLink = Schema.Struct({
  platform: SocialLinkPlatform,
  url: Schema.String,
  position: Schema.Int,
})

export const PublicProfileMix = Schema.Struct({
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  title: Schema.String,
  slug: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  thumbnailUrl: Schema.NullOr(Schema.String),
  type: Schema.Literals(['mix', 'track', 'misc']),
  showId: Schema.NullOr(Schema.String),
})

export const PublicProfileShow = Schema.Struct({
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  title: Schema.String,
  slug: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  thumbnailUrl: Schema.NullOr(Schema.String),
})

export const PublicProfileEditorial = Schema.Struct({
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  title: Schema.String,
  slug: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  thumbnailUrl: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
})

export const PublicProfileTweet = Schema.Struct({
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  title: Schema.NullOr(Schema.String),
  slug: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  createdAt: Schema.String,
})

export const PublicProfileDetails = Schema.Struct({
  kind: Schema.Literals(['user', 'artist']),
  id: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  name: Schema.String,
  username: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  bio: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  socialLinks: Schema.Array(PublicProfileSocialLink),
})

export const PublicProfileContentHasMore = Schema.Struct({
  socialLinks: Schema.Boolean,
  mixes: Schema.Boolean,
  shows: Schema.Boolean,
  editorials: Schema.Boolean,
  tweets: Schema.Boolean,
})

export const PublicProfileContent = Schema.Struct({
  mixes: Schema.Array(PublicProfileMix),
  shows: Schema.Array(PublicProfileShow),
  editorials: Schema.Array(PublicProfileEditorial),
  tweets: Schema.Array(PublicProfileTweet),
})

export const GetPublicProfileDetailsResult = Schema.Struct({
  endpoint: EndpointIdentity,
  profile: PublicProfileDetails,
  content: PublicProfileContent,
  pagination: Schema.Struct({
    limit: Schema.Int,
    offset: Schema.Int,
    hasMore: PublicProfileContentHasMore,
  }),
})
