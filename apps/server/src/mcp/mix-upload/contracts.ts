import { Schema } from 'effect'

import { MAX_AUDIO_SIZE, sanitizeKeySegment } from '@/services/upload-policy'

import { EndpointIdentity } from '../contracts'
import { CreatorRevision } from '../creator/contracts'

const RequestId = Schema.String.check(Schema.isUUID(4))

const MixId = Schema.String.check(Schema.isUUID())

export const PrepareMixAudioInput = Schema.Struct({
  requestId: RequestId,
  fileName: Schema.NonEmptyString.check(
    Schema.isMaxLength(255),
    Schema.makeFilter((name) => !['.', '..'].includes(sanitizeKeySegment(name))),
  ),
  contentType: Schema.Literals(['audio/mpeg', 'audio/mp4', 'audio/wav', 'audio/flac', 'audio/ogg']),
  fileSize: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: MAX_AUDIO_SIZE })),
  contentMd5: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9+/]{22}==$/)),
})

export const MixAudioReceipt = Schema.Struct({
  assetId: RequestId,
  key: Schema.NonEmptyString,
  bucket: Schema.NonEmptyString,
  fileSize: PrepareMixAudioInput.fields.fileSize,
  expiresAt: Schema.Number,
})

export const PreparedMixAudio = Schema.Struct({
  endpoint: EndpointIdentity,
  upload: Schema.Struct({
    ...MixAudioReceipt.fields,
    requestId: RequestId,
    uploadUrl: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
  }),
})

export const CreateDraftMixInput = Schema.Struct({
  requestId: RequestId,
  upload: PrepareMixAudioInput,
  title: Schema.NonEmptyString.check(
    Schema.isMaxLength(300),
    Schema.makeFilter((value) => value.trim().length > 0),
  ),
  content: Schema.String.check(Schema.isMaxLength(100_000)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20_000))),
  showId: Schema.optionalKey(MixId),
  episodeNumber: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
  ),
})

export const GetDraftMixInput = Schema.Struct({ mixId: MixId })

export const DraftMixResult = Schema.Struct({
  endpoint: EndpointIdentity,
  mix: Schema.Struct({
    id: MixId,
    slug: Schema.String,
    title: Schema.String,
    description: Schema.NullOr(Schema.String),
    content: Schema.String,
    url: Schema.String,
    draft: Schema.Literal(true),
    revision: CreatorRevision,
    showId: Schema.NullOr(MixId),
    episodeNumber: Schema.NullOr(Schema.Int),
  }),
})
