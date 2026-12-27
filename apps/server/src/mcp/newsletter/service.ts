import { sql } from 'drizzle-orm'
import { Clock, Context, Effect, Layer, Schema } from 'effect'

import { Database } from '@/db/layer'
import {
  NewsletterUnsubscribeSelector,
  NewsletterUnsubscribeService,
  NewsletterUnsubscribeServiceLayer,
} from '@/services/newsletter-unsubscribe'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import {
  type GetNewsletterSubscriberInput,
  NewsletterSubscriberResult,
  type SubscribeToNewsletterInput,
  UnsubscribeFromNewsletterResult,
  type UnsubscribeFromNewsletterInput,
} from './contracts'

const unavailable = () =>
  new McpToolError({
    code: 'unavailable',
    message: 'Newsletter operation unavailable. Read status before retrying.',
  })

const makeNewsletter = Effect.gen(function* () {
  const db = yield* Database
  const authorization = yield* McpAuthorization
  const clock = yield* Clock.Clock
  const config = yield* EditorialMcpConfig
  const newsletterUnsubscribe = yield* NewsletterUnsubscribeService

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(config).pipe(
    Effect.mapError(unavailable),
  )

  const authorize = (scope: 'newsletter:read' | 'newsletter:write') =>
    authorization
      .highTrust(scope)
      .pipe(
        Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
      )

  const blockedPreferences = (email: string) => sql`
    exists (
      select 1 from user
      join user_email_preferences p on p.userId = user.id
      where user.email = ${email}
      and (p.globalUnsubscribe = 1 or p.promotionalEnabled = 0)
    ) or exists (
      select 1 from newsletter_subscribers n
      join user_email_preferences p on p.userId = n.userId
      where n.email = ${email}
      and (p.globalUnsubscribe = 1 or p.promotionalEnabled = 0)
    )`

  const suppressed = (email: string) => sql`
    exists (
      select 1 from email_delivery_logs
      where recipientEmail = ${email}
      and (failureCategory = 'recipient-suppressed'
        or bouncedAt is not null or complainedAt is not null)
    )`

  const read = (email: string) =>
    Effect.tryPromise({
      try: () =>
        db.all(sql`
        select ${email} as email, case
          when ${suppressed(email)} then 'suppressed'
          when ${blockedPreferences(email)} or exists (
            select 1 from newsletter_subscribers
            where email = ${email} and unsubscribedAt is not null
          ) then 'unsubscribed'
          when exists (
            select 1 from newsletter_subscribers where email = ${email}
          ) then 'subscribed'
          else 'not_subscribed'
        end as status
      `),
      catch: unavailable,
    }).pipe(
      Effect.flatMap((rows) =>
        Schema.decodeUnknownEffect(
          Schema.Struct({
            email: NewsletterSubscriberResult.fields.email,
            status: NewsletterSubscriberResult.fields.status,
          }),
        )(rows[0]),
      ),
      Effect.mapError(unavailable),
      Effect.map((result) => ({ endpoint, ...result })),
    )

  const getNewsletterSubscriber = Effect.fn('NewsletterMcp.getNewsletterSubscriber')(function* (
    input: typeof GetNewsletterSubscriberInput.Type,
  ) {
    yield* authorize('newsletter:read')

    return yield* read(input.email.toLowerCase())
  })

  const subscribeToNewsletter = Effect.fn('NewsletterMcp.subscribeToNewsletter')(function* (
    input: typeof SubscribeToNewsletterInput.Type,
  ) {
    yield* authorize('newsletter:write')
    const email = input.email.toLowerCase()
    const now = yield* clock.currentTimeMillis

    const inserted = yield* Effect.tryPromise({
      try: () =>
        db.all(sql`
        insert into newsletter_subscribers
          (id, email, source, userId, unsubscribeToken, createdAt, updatedAt)
        select ${crypto.randomUUID()}, ${email}, 'admin_mcp',
          (select id from user where email = ${email} limit 1),
          ${crypto.randomUUID()}, ${now}, ${now}
        where not (${blockedPreferences(email)}) and not (${suppressed(email)})
        on conflict(email) do nothing
        returning email
      `),
      catch: unavailable,
    })

    const rows = yield* Schema.decodeUnknownEffect(
      Schema.Array(Schema.Struct({ email: Schema.String })).check(Schema.isMaxLength(1)),
    )(inserted).pipe(Effect.mapError(unavailable))

    const result = yield* read(email)

    return { ...result, created: rows.length === 1, emailDelivery: 'not_requested' as const }
  })

  const unsubscribeFromNewsletter = Effect.fn('NewsletterMcp.unsubscribeFromNewsletter')(function* (
    input: typeof UnsubscribeFromNewsletterInput.Type,
  ) {
    yield* authorize('newsletter:write')
    const email = input.email.toLowerCase()

    const outcome = yield* newsletterUnsubscribe
      .unsubscribe(NewsletterUnsubscribeSelector.cases.Email.make({ email }))
      .pipe(Effect.mapError(unavailable))

    const result = yield* read(email)

    return yield* Schema.decodeUnknownEffect(UnsubscribeFromNewsletterResult)({
      ...result,
      changed: outcome.transitioned,
      emailDelivery: 'not_requested',
    }).pipe(Effect.mapError(unavailable))
  })

  return { getNewsletterSubscriber, subscribeToNewsletter, unsubscribeFromNewsletter }
})

export class NewsletterMcpService extends Context.Service<
  NewsletterMcpService,
  Effect.Success<typeof makeNewsletter>
>()('gbfm/mcp/Newsletter') {}

export const NewsletterMcpServiceLayer = Layer.effect(NewsletterMcpService, makeNewsletter).pipe(
  Layer.provide(Layer.mergeAll(McpAuthorizationLive, NewsletterUnsubscribeServiceLayer)),
)
