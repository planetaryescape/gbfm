import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

const Limit = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))

const Offset = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))

const Revision = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
)

const PageInput = Schema.Struct({
  limit: Schema.optionalKey(Limit),
  offset: Schema.optionalKey(Offset),
})

const Tag = Schema.NonEmptyString.check(
  Schema.isMaxLength(100),
  Schema.makeFilter((value) => value.trim().length > 0),
)

const Query = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => value.trim().length > 0),
)

const Slug = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => value.trim().length > 0),
)

export const ContentBrowsePagination = Schema.Struct({
  limit: Schema.Int,
  offset: Schema.Int,
  total: Schema.Int,
  hasMore: Schema.Boolean,
})

export const ListManagedEditorialsInput = Schema.Struct({
  ...PageInput.fields,
  draft: Schema.optionalKey(Schema.Boolean),
  query: Schema.optionalKey(Query),
})

export const ListManagedMixesInput = Schema.Struct({
  ...PageInput.fields,
  tag: Schema.optionalKey(Tag),
  sort: Schema.optionalKey(Schema.Literals(['created', 'plays'])),
  order: Schema.optionalKey(Schema.Literals(['asc', 'desc'])),
})

export const ListManagedShowsInput = PageInput

export const ListPublicShowsInput = PageInput

export const ListPublicAudioInput = Schema.Struct({
  ...PageInput.fields,
  type: Schema.optionalKey(Schema.Literals(['mix', 'track', 'misc'])),
  tag: Schema.optionalKey(Tag),
})

export const ListPublicCollectionsInput = PageInput

export const GetPublicReleaseInput = Schema.Struct({ slug: Slug })

export const ManagedEditorial = Schema.Struct({
  postId: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.NullOr(Schema.String),
  description: Schema.NullOr(Schema.String),
  draft: Schema.Boolean,
  tags: Schema.Array(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

export const ManagedEditorialPage = Schema.Struct({
  endpoint: EndpointIdentity,
  editorials: Schema.Array(ManagedEditorial).check(Schema.isMaxLength(50)),
  pagination: ContentBrowsePagination,
})

export const ManagedMix = Schema.Struct({
  mixId: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  draft: Schema.Boolean,
  revision: Revision,
  showId: Schema.NullOr(Schema.String),
  episodeNumber: Schema.NullOr(Schema.Int),
  tags: Schema.Array(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

export const ManagedMixPage = Schema.Struct({
  endpoint: EndpointIdentity,
  mixes: Schema.Array(ManagedMix).check(Schema.isMaxLength(50)),
  pagination: ContentBrowsePagination,
})

export const ManagedShow = Schema.Struct({
  showId: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  draft: Schema.Boolean,
  revision: Revision,
  tags: Schema.Array(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

export const ManagedShowPage = Schema.Struct({
  endpoint: EndpointIdentity,
  shows: Schema.Array(ManagedShow).check(Schema.isMaxLength(50)),
  pagination: ContentBrowsePagination,
})

export const PublicShow = Schema.Struct({
  showId: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  reviewUrl: Schema.String,
})

export const PublicShowPage = Schema.Struct({
  endpoint: EndpointIdentity,
  shows: Schema.Array(PublicShow).check(Schema.isMaxLength(50)),
  pagination: ContentBrowsePagination,
})

export const PublicAudio = Schema.Struct({
  audioId: Schema.NonEmptyString,
  type: Schema.Literals(['mix', 'track', 'misc']),
  slug: Schema.NonEmptyString,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
})

export const PublicAudioPage = Schema.Struct({
  endpoint: EndpointIdentity,
  audio: Schema.Array(PublicAudio).check(Schema.isMaxLength(50)),
  pagination: ContentBrowsePagination,
})

export const PublicCollection = Schema.Struct({
  collectionId: Schema.NonEmptyString,
  title: Schema.String,
  description: Schema.String,
  ownerName: Schema.String,
})

export const PublicCollectionPage = Schema.Struct({
  endpoint: EndpointIdentity,
  collections: Schema.Array(PublicCollection).check(Schema.isMaxLength(50)),
  pagination: ContentBrowsePagination,
})

const StreamingLink = Schema.Struct({
  platform: Schema.String,
  url: Schema.String,
})

export const PublicRelease = Schema.Struct({
  releaseId: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  tags: Schema.Array(Schema.String),
  labelId: Schema.NonEmptyString,
  releaseDate: Schema.NullOr(Schema.String),
  streamingLinks: Schema.NullOr(Schema.Array(StreamingLink)),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  reviewUrl: Schema.String,
})

export const PublicReleaseResult = Schema.Struct({
  endpoint: EndpointIdentity,
  release: PublicRelease,
})
