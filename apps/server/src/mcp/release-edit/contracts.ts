import { Schema } from 'effect'

import { MAX_IMAGE_SIZE, sanitizeKeySegment } from '@/services/upload-policy'

import { EndpointIdentity } from '../contracts'

const RequestId = Schema.String.check(Schema.isUUID(4))

export const ReleaseRevision = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
)

const ReleaseId = Schema.NonEmptyString.check(Schema.isMaxLength(200))

const TargetSlug = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => value.trim().length > 0),
)

export const ReleaseTitle = Schema.NonEmptyString.check(
  Schema.isMaxLength(300),
  Schema.makeFilter((value) => value.trim().length > 0),
)

export const ReleaseDescription = Schema.NullOr(Schema.String.check(Schema.isMaxLength(20_000)))

export const ReleaseContent = Schema.String.check(Schema.isMaxLength(100_000))

const ReleaseTags = Schema.Array(
  Schema.NonEmptyString.check(
    Schema.isMaxLength(100),
    Schema.makeFilter((value) => value.trim().length > 0),
  ),
).check(Schema.isMaxLength(50))

const ReleaseDateString = Schema.String.check(
  Schema.isMaxLength(64),
  Schema.makeFilter((value) => {
    if (value.trim().length === 0) return false
    const date = new Date(value)

    return Number.isFinite(date.getTime())
  }),
)

const HttpUrl = Schema.NonEmptyString.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    try {
      const url = new URL(value)

      return (
        (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
      )
    } catch {
      return false
    }
  }),
)

const ReleaseStreamingLink = Schema.Struct({
  platform: Schema.NonEmptyString.check(
    Schema.isMaxLength(100),
    Schema.makeFilter((value) => value.trim().length > 0),
  ),
  url: HttpUrl,
})

const ReleaseStreamingLinks = Schema.Array(ReleaseStreamingLink).check(Schema.isMaxLength(50))

const ReleaseTarget = Schema.Union([
  Schema.Struct({ id: ReleaseId }),
  Schema.Struct({ slug: TargetSlug }),
])

export const CreateReleaseInput = Schema.Struct({
  requestId: RequestId,
  title: ReleaseTitle,
  slug: Schema.optionalKey(TargetSlug),
  description: Schema.optionalKey(ReleaseDescription),
  content: ReleaseContent,
  labelId: ReleaseId,
  releaseDate: ReleaseDateString,
  tags: Schema.optionalKey(ReleaseTags),
  streamingLinks: Schema.optionalKey(ReleaseStreamingLinks),
})

export const GetReleaseForEditInput = Schema.Struct({
  target: ReleaseTarget,
})

export const UpdateReleaseMetadataInput = Schema.Struct({
  requestId: RequestId,
  target: ReleaseTarget,
  expectedRevision: ReleaseRevision,
  title: Schema.optionalKey(ReleaseTitle),
  description: Schema.optionalKey(ReleaseDescription),
  slug: Schema.optionalKey(TargetSlug),
  content: Schema.optionalKey(ReleaseContent),
  tags: Schema.optionalKey(ReleaseTags),
  labelId: Schema.optionalKey(ReleaseId),
  releaseDate: Schema.optionalKey(ReleaseDateString),
  streamingLinks: Schema.optionalKey(ReleaseStreamingLinks),
}).check(
  Schema.makeFilter(
    (input) =>
      input.title !== undefined ||
      input.description !== undefined ||
      input.slug !== undefined ||
      input.content !== undefined ||
      input.tags !== undefined ||
      input.labelId !== undefined ||
      input.releaseDate !== undefined ||
      input.streamingLinks !== undefined,
  ),
)

export const PublishReleaseInput = Schema.Struct({
  requestId: RequestId,
  target: ReleaseTarget,
  expectedRevision: ReleaseRevision,
})

export const UnpublishReleaseInput = Schema.Struct({
  requestId: RequestId,
  target: ReleaseTarget,
  expectedRevision: ReleaseRevision,
})

export const DeleteReleaseInput = Schema.Struct({
  requestId: RequestId,
  target: ReleaseTarget,
  expectedRevision: ReleaseRevision,
})

export const PrepareReleaseArtworkUploadInput = Schema.Struct({
  requestId: RequestId,
  fileName: Schema.NonEmptyString.check(
    Schema.isMaxLength(255),
    Schema.makeFilter((name) => !['.', '..'].includes(sanitizeKeySegment(name))),
  ),
  contentType: Schema.Literals(['image/jpeg', 'image/png', 'image/webp']),
  fileSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_IMAGE_SIZE })),
  contentMd5: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{22}==$/)),
})

export const PreparedReleaseArtworkUpload = Schema.Struct({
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

export const ReplaceReleaseArtworkInput = Schema.Struct({
  requestId: RequestId,
  target: ReleaseTarget,
  expectedRevision: ReleaseRevision,
  coverUpload: PrepareReleaseArtworkUploadInput,
})

export const ReleaseCommandResult = Schema.Struct({
  endpoint: EndpointIdentity,
  status: Schema.Literal('applied'),
  replayed: Schema.Boolean,
  target: Schema.Struct({
    kind: Schema.Literal('release'),
    targetId: ReleaseId,
    revision: ReleaseRevision,
    state: Schema.Literals(['published', 'unpublished', 'deleted']),
  }),
})

export const ReleaseForEditResult = Schema.Struct({
  endpoint: EndpointIdentity,
  release: Schema.Struct({
    id: ReleaseId,
    slug: TargetSlug,
    title: Schema.String,
    description: ReleaseDescription,
    content: ReleaseContent,
    draft: Schema.Boolean,
    revision: ReleaseRevision,
    tags: Schema.Array(Schema.String),
    labelId: ReleaseId,
    releaseDate: Schema.NullOr(Schema.String),
    streamingLinks: Schema.NullOr(Schema.Array(ReleaseStreamingLink)),
    thumbnailUrl: Schema.NullOr(Schema.String),
    createdAt: Schema.String,
    updatedAt: Schema.String,
  }),
})
