import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

export {
  AbortMultipartUploadInput,
  CompleteMultipartUploadInput,
  InitMultipartUploadInput,
  PresignImageUploadInput,
  PresignMultipartPartInput,
} from '@gbfm/api/upload'

const UploadKey = Schema.NonEmptyString.check(Schema.isMaxLength(2048))

const UploadId = Schema.NonEmptyString.check(Schema.isMaxLength(2048))

const ExpirySeconds = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 86_400 }))

export const MultipartStatusInput = Schema.Struct({
  key: UploadKey,
  uploadId: UploadId,
})

export const PreparedImageUploadResult = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    uploadUrl: Schema.NonEmptyString,
    publicUrl: Schema.NonEmptyString,
    key: UploadKey,
    expiresInSeconds: ExpirySeconds,
  }),
})

export const InitMultipartUploadResult = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    uploadId: UploadId,
    key: UploadKey,
    chunkSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 67108864 })),
  }),
})

export const PresignedPartResult = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    url: Schema.NonEmptyString,
    partNumber: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
    expiresInSeconds: ExpirySeconds,
  }),
})

export const CompletedMultipartUploadResult = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    url: Schema.NonEmptyString,
    key: UploadKey,
  }),
})

export const AbortedMultipartUploadResult = Schema.Struct({
  endpoint: EndpointIdentity,
  ok: Schema.Literal(true),
})

const MultipartPart = Schema.Struct({
  partNumber: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 10_000 })),
  etag: Schema.NonEmptyString.check(Schema.isMaxLength(1024)),
  size: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2147483648 })),
})

export const MultipartUploadStatusResult = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    key: UploadKey,
    parts: Schema.Array(MultipartPart).check(Schema.isMaxLength(10_000)),
  }),
})
