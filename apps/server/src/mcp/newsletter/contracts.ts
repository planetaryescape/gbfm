import { Schema } from 'effect'

import { EndpointIdentity } from '../contracts'

export const NewsletterEmail = Schema.Trim.check(
  Schema.isMaxLength(254),
  Schema.isPattern(
    /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}$/,
  ),
)

export const GetNewsletterSubscriberInput = Schema.Struct({ email: NewsletterEmail })

export const SubscribeToNewsletterInput = Schema.Struct({
  email: NewsletterEmail,
  consentConfirmed: Schema.Literal(true),
})

export const UnsubscribeFromNewsletterInput = Schema.Struct({ email: NewsletterEmail })

export const NewsletterSubscriberResult = Schema.Struct({
  endpoint: EndpointIdentity,
  email: NewsletterEmail,
  status: Schema.Literals(['not_subscribed', 'subscribed', 'unsubscribed', 'suppressed']),
})

export const SubscribeToNewsletterResult = Schema.Struct({
  ...NewsletterSubscriberResult.fields,
  created: Schema.Boolean,
  emailDelivery: Schema.Literal('not_requested'),
})

export const UnsubscribeFromNewsletterResult = Schema.Struct({
  ...NewsletterSubscriberResult.fields,
  changed: Schema.Boolean,
  emailDelivery: Schema.Literal('not_requested'),
})
