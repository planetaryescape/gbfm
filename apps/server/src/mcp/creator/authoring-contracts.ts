import { Schema } from 'effect'

import { MAX_IMAGE_SIZE, sanitizeKeySegment } from '@/services/upload-policy'

import { EndpointIdentity } from '../contracts'
import { PrepareMixAudioInput } from '../mix-upload/contracts'
import { CreatorRevision } from './contracts'

const RequestId = Schema.String.check(Schema.isUUID(4))

const TargetId = Schema.String.check(Schema.isUUID())

const TargetSlug = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => value.trim().length > 0),
)

export const Title = Schema.NonEmptyString.check(
  Schema.isMaxLength(300),
  Schema.makeFilter((value) => value.trim().length > 0),
)

export const Description = Schema.NullOr(Schema.String.check(Schema.isMaxLength(20_000)))

export const Content = Schema.String.check(Schema.isMaxLength(100_000))

export const Tags = Schema.Array(
  Schema.NonEmptyString.check(
    Schema.isMaxLength(100),
    Schema.makeFilter((value) => value.trim().length > 0),
  ),
).check(Schema.isMaxLength(50))

const CreatorIds = Schema.Array(Schema.NonEmptyString.check(Schema.isMaxLength(200))).check(
  Schema.isMaxLength(50),
)

const EpisodeNumber = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
)

const MixTarget = Schema.Union([
  Schema.Struct({ id: TargetId }),
  Schema.Struct({ slug: TargetSlug }),
])

const ShowTarget = Schema.Union([
  Schema.Struct({ id: TargetId }),
  Schema.Struct({ slug: TargetSlug }),
])

export const UpdateMixMetadataInput = Schema.Struct({
  requestId: RequestId,
  target: MixTarget,
  expectedRevision: CreatorRevision,
  title: Schema.optionalKey(Title),
  description: Schema.optionalKey(Description),
  slug: Schema.optionalKey(TargetSlug),
  tags: Schema.optionalKey(Tags),
  artistIds: Schema.optionalKey(CreatorIds),
  creatorIds: Schema.optionalKey(CreatorIds),
  showId: Schema.optionalKey(Schema.NullOr(TargetId)),
  episodeNumber: Schema.optionalKey(Schema.NullOr(EpisodeNumber)),
}).check(
  Schema.makeFilter(
    (input) =>
      input.title !== undefined ||
      input.description !== undefined ||
      input.slug !== undefined ||
      input.tags !== undefined ||
      input.artistIds !== undefined ||
      input.creatorIds !== undefined ||
      input.showId !== undefined ||
      input.episodeNumber !== undefined,
  ),
)

export const PublishMixInput = Schema.Struct({
  requestId: RequestId,
  target: MixTarget,
  expectedRevision: CreatorRevision,
})

export const ReplaceMixAudioInput = Schema.Struct({
  requestId: RequestId,
  target: MixTarget,
  expectedRevision: CreatorRevision,
  upload: PrepareMixAudioInput,
})

export const PrepareArtworkUploadInput = Schema.Struct({
  requestId: RequestId,
  fileName: Schema.NonEmptyString.check(
    Schema.isMaxLength(255),
    Schema.makeFilter((name) => !['.', '..'].includes(sanitizeKeySegment(name))),
  ),
  contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
  fileSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_IMAGE_SIZE })),
  contentMd5: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{22}==$/)),
})

export const PreparedArtworkUpload = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    requestId: RequestId,
    assetId: Schema.NonEmptyString,
    key: Schema.NonEmptyString,
    bucket: Schema.NonEmptyString,
    uploadUrl: Schema.String,
    publicUrl: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
    fileSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_IMAGE_SIZE })),
    expiresAt: Schema.Number,
  }),
})

export const ReplaceMixArtworkInput = Schema.Struct({
  requestId: RequestId,
  target: MixTarget,
  expectedRevision: CreatorRevision,
  coverUpload: Schema.optionalKey(PrepareArtworkUploadInput),
  bannerUpload: Schema.optionalKey(PrepareArtworkUploadInput),
}).check(
  Schema.makeFilter((input) => input.coverUpload !== undefined || input.bannerUpload !== undefined),
)

export const CreateShowInput = Schema.Struct({
  requestId: RequestId,
  title: Title,
  slug: Schema.optionalKey(TargetSlug),
  description: Schema.optionalKey(Description),
  content: Content,
  tags: Schema.optionalKey(Tags),
  hostIds: Schema.optionalKey(CreatorIds),
})

export const UpdateShowMetadataInput = Schema.Struct({
  requestId: RequestId,
  target: ShowTarget,
  expectedRevision: CreatorRevision,
  title: Schema.optionalKey(Title),
  description: Schema.optionalKey(Description),
  slug: Schema.optionalKey(TargetSlug),
  content: Schema.optionalKey(Content),
  tags: Schema.optionalKey(Tags),
  hostIds: Schema.optionalKey(CreatorIds),
}).check(
  Schema.makeFilter(
    (input) =>
      input.title !== undefined ||
      input.description !== undefined ||
      input.slug !== undefined ||
      input.content !== undefined ||
      input.tags !== undefined ||
      input.hostIds !== undefined,
  ),
)

export const GetShowForEditInput = Schema.Struct({
  target: ShowTarget,
})

export const PublishShowInput = Schema.Struct({
  requestId: RequestId,
  target: ShowTarget,
  expectedRevision: CreatorRevision,
})

export const ReplaceShowArtworkInput = Schema.Struct({
  requestId: RequestId,
  target: ShowTarget,
  expectedRevision: CreatorRevision,
  coverUpload: Schema.optionalKey(PrepareArtworkUploadInput),
  bannerUpload: Schema.optionalKey(PrepareArtworkUploadInput),
}).check(
  Schema.makeFilter((input) => input.coverUpload !== undefined || input.bannerUpload !== undefined),
)

export const ShowForEditResult = Schema.Struct({
  endpoint: EndpointIdentity,
  show: Schema.Struct({
    id: TargetId,
    slug: TargetSlug,
    title: Schema.String,
    description: Description,
    content: Content,
    draft: Schema.Boolean,
    revision: CreatorRevision,
    tags: Schema.Array(Schema.String),
    hostIds: Schema.Array(Schema.NonEmptyString),
    thumbnailUrl: Schema.NullOr(Schema.String),
    bannerImageUrl: Schema.NullOr(Schema.String),
    createdAt: Schema.String,
    updatedAt: Schema.String,
  }),
})
