import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'
import { CreatorRevision } from '../creator/contracts'

const RequestId = Schema.String.check(Schema.isUUID(4))

const MixIdentifier = Schema.NonEmptyString.check(Schema.isMaxLength(200))

const MixContent = Schema.String.check(Schema.isMaxLength(100_000))

export const GetMixForEditInput = Schema.Struct({
  id: Schema.optionalKey(MixIdentifier),
  slug: Schema.optionalKey(MixIdentifier),
}).check(Schema.makeFilter((input) => (input.id !== undefined) !== (input.slug !== undefined)))

export const MixForEditResult = Schema.Struct({
  endpoint: EndpointIdentity,
  mix: Schema.Struct({
    id: Schema.NonEmptyString,
    slug: Schema.NonEmptyString,
    title: Schema.String,
    content: Schema.String,
    draft: Schema.Boolean,
    revision: CreatorRevision,
  }),
})

export const UpdateMixContentInput = Schema.Struct({
  requestId: RequestId,
  id: Schema.optionalKey(MixIdentifier),
  slug: Schema.optionalKey(MixIdentifier),
  expectedRevision: CreatorRevision,
  content: MixContent,
}).check(Schema.makeFilter((input) => (input.id !== undefined) !== (input.slug !== undefined)))

export const UpdatedMixSummary = Schema.Struct({
  id: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.String,
  draft: Schema.Boolean,
  revision: CreatorRevision,
})

export const UpdateMixContentResult = Schema.Struct({
  endpoint: EndpointIdentity,
  status: Schema.Literal('applied'),
  replayed: Schema.Boolean,
  mix: UpdatedMixSummary,
})
