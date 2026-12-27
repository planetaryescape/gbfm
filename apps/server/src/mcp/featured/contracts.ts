import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

const MixId = Schema.NonEmptyString.check(Schema.isMaxLength(200))

export const FeaturedMixSelection = Schema.Struct({
  mixId: Schema.NullOr(MixId),
})

const FeaturedMixSummary = Schema.Struct({
  id: MixId,
  title: Schema.String,
})

export const FeaturedMixSettingsResult = Schema.Struct({
  endpoint: EndpointIdentity,
  mixId: Schema.NullOr(MixId),
  unavailableTitle: Schema.NullOr(Schema.String),
  mixes: Schema.Array(FeaturedMixSummary),
})

export const SetFeaturedMixResult = Schema.Struct({
  endpoint: EndpointIdentity,
  mixId: Schema.NullOr(MixId),
})
