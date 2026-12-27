import { and, eq, isNull } from 'drizzle-orm'
import { Clock, Context, Effect, Layer, Match, Schema } from 'effect'

import { Database } from '@/db/layer'
import { newsletterSubscribersTable } from '@/db/newsletter.schema'
import { DatabaseError, getErrorMessage } from '@/errors'
import { globalUnsubscribe } from '@/repositories/email-preferences.repository'

export const NewsletterUnsubscribeSelector = Schema.TaggedUnion({
  Email: { email: Schema.String },
  Token: { token: Schema.String },
})

export type NewsletterUnsubscribeSelector = typeof NewsletterUnsubscribeSelector.Type

export const NewsletterUnsubscribeOutcome = Schema.Struct({
  transitioned: Schema.Boolean,
  subscriber: Schema.NullOr(Schema.Struct({ email: Schema.String })),
})

export type NewsletterUnsubscribeOutcome = typeof NewsletterUnsubscribeOutcome.Type

const SubscriberRows = Schema.Array(
  Schema.Struct({
    email: Schema.String,
    userId: Schema.NullOr(Schema.String),
  }),
).check(Schema.isMaxLength(1))

export interface NewsletterUnsubscribeCapability {
  readonly unsubscribe: (
    selector: NewsletterUnsubscribeSelector,
  ) => Effect.Effect<NewsletterUnsubscribeOutcome, DatabaseError>
}

const makeNewsletterUnsubscribe = Effect.gen(function* () {
  const db = yield* Database
  const clock = yield* Clock.Clock

  const unsubscribe = Effect.fn('NewsletterUnsubscribe.unsubscribe')(function* (
    selector: NewsletterUnsubscribeSelector,
  ) {
    const where = Match.value(selector).pipe(
      Match.tag('Email', ({ email }) => eq(newsletterSubscribersTable.email, email)),
      Match.tag('Token', ({ token }) => eq(newsletterSubscribersTable.unsubscribeToken, token)),
      Match.exhaustive,
    )

    const now = yield* clock.currentTimeMillis

    const transitionedRows = yield* Effect.tryPromise({
      try: () =>
        db
          .update(newsletterSubscribersTable)
          .set({ unsubscribedAt: new Date(now) })
          .where(and(where, isNull(newsletterSubscribersTable.unsubscribedAt)))
          .returning({
            email: newsletterSubscribersTable.email,
            userId: newsletterSubscribersTable.userId,
          }),
      catch: (cause) =>
        new DatabaseError({
          message: `Failed to unsubscribe from newsletter: ${getErrorMessage(cause)}`,
          operation: 'update',
          table: 'newsletter_subscribers',
        }),
    }).pipe(
      Effect.flatMap((rows) =>
        Schema.decodeUnknownEffect(SubscriberRows)(rows).pipe(
          Effect.mapError(
            () =>
              new DatabaseError({
                message: 'Failed to decode newsletter subscriber',
                operation: 'update',
                table: 'newsletter_subscribers',
              }),
          ),
        ),
      ),
    )

    const transitioned = transitionedRows.length === 1
    let subscriber = transitionedRows[0]

    if (!transitioned) {
      const existingRows = yield* Effect.tryPromise({
        try: () =>
          db
            .select({
              email: newsletterSubscribersTable.email,
              userId: newsletterSubscribersTable.userId,
            })
            .from(newsletterSubscribersTable)
            .where(where)
            .limit(1),
        catch: (cause) =>
          new DatabaseError({
            message: `Failed to look up newsletter subscriber: ${getErrorMessage(cause)}`,
            operation: 'select',
            table: 'newsletter_subscribers',
          }),
      }).pipe(
        Effect.flatMap((rows) =>
          Schema.decodeUnknownEffect(SubscriberRows)(rows).pipe(
            Effect.mapError(
              () =>
                new DatabaseError({
                  message: 'Failed to decode newsletter subscriber',
                  operation: 'select',
                  table: 'newsletter_subscribers',
                }),
            ),
          ),
        ),
      )

      subscriber = existingRows[0]
    }

    const subscriberUserId = subscriber?.userId

    if (subscriberUserId) {
      yield* Effect.tryPromise({
        try: () => globalUnsubscribe(subscriberUserId, db),
        catch: (cause) =>
          new DatabaseError({
            message: `Failed to propagate newsletter unsubscribe: ${getErrorMessage(cause)}`,
            operation: 'update',
            table: 'user_email_preferences',
          }),
      })
    }

    return {
      transitioned,
      subscriber: subscriber ? { email: subscriber.email } : null,
    }
  })

  return { unsubscribe }
})

export class NewsletterUnsubscribeService extends Context.Service<
  NewsletterUnsubscribeService,
  NewsletterUnsubscribeCapability
>()('gbfm/services/NewsletterUnsubscribe') {}

export const NewsletterUnsubscribeServiceLayer = Layer.effect(
  NewsletterUnsubscribeService,
  makeNewsletterUnsubscribe,
)
