import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

const Slug = Schema.NonEmptyString.check(Schema.isMaxLength(500))

export const GenerateQrPdfInput = Schema.Struct({
  slug: Slug,
})

const PublicPdfUrl = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.makeFilter((value) => {
    const url = URL.parse(value)

    return url !== null &&
      ['http:', 'https:'].includes(url.protocol) &&
      !url.username &&
      !url.password &&
      url.search === '' &&
      url.hash === ''
      ? undefined
      : 'Expected a canonical public HTTP(S) URL without credentials, query or fragment'
  }),
)

const GeneratedPdf = Schema.Struct({
  url: PublicPdfUrl,
  cached: Schema.Boolean,
})

export const GenerateMixQrPdfResult = Schema.Struct({
  endpoint: EndpointIdentity,
  target: Schema.Struct({ kind: Schema.Literal('mix'), slug: Slug }),
  pdf: GeneratedPdf,
})

export const GenerateShowQrPdfResult = Schema.Struct({
  endpoint: EndpointIdentity,
  target: Schema.Struct({ kind: Schema.Literal('show'), slug: Slug }),
  pdf: GeneratedPdf,
})
