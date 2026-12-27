import { Schema } from 'effect'

import { EndpointIdentity, GetPostResult } from '../contracts'
import { EditorialMutationFields, SetDraftTagsInput } from '../editorial-music/contracts'

const CoauthorId = Schema.NonEmptyString.check(Schema.isMaxLength(200))

export const CoauthorIds = Schema.Array(CoauthorId).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(50),
  Schema.makeFilter((ids) => new Set(ids).size === ids.length),
)

const CatalogueId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
)

const MusicEntityType = Schema.Literals(['album', 'track', 'playlist'])

export const SetPublishedEditorialTagsInput = Schema.Struct({
  ...EditorialMutationFields,
  tags: SetDraftTagsInput.fields.tags,
})

export const SetEditorialCoauthorsInput = Schema.Struct({
  ...EditorialMutationFields,
  creatorIds: CoauthorIds,
})

export const SetMicroMusicInput = Schema.Struct({
  ...EditorialMutationFields,
  musicEntityType: Schema.NullOr(MusicEntityType),
  musicEntityId: Schema.NullOr(CatalogueId),
}).check(
  Schema.makeFilter((input) => (input.musicEntityType === null) === (input.musicEntityId === null)),
)

export const EditorialAuthoringPost = Schema.Struct({
  ...GetPostResult.fields.post.fields,
  musicEntityType: Schema.NullOr(Schema.String),
  musicEntityId: Schema.NullOr(Schema.String),
})

export const EditorialAuthoringResult = Schema.Struct({
  endpoint: EndpointIdentity,
  post: EditorialAuthoringPost,
})
