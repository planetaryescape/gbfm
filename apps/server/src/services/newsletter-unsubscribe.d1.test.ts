import { eq, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { userEmailPreferencesTable } from '@/db/email.schema'
import { DatabaseLayer, makeDatabaseClient } from '@/db/layer'
import { newsletterSubscribersTable } from '@/db/newsletter.schema'
import { withTestLayer } from '@/test/effect'
import { createMigratedD1Database } from '@/test/migrate-d1'
import { reminderClock } from '@/test/reminder-clock'

import {
  NewsletterUnsubscribeSelector,
  NewsletterUnsubscribeService,
  NewsletterUnsubscribeServiceLayer,
} from './newsletter-unsubscribe'

const tokens = {
  tokenLinked: '11111111-1111-4111-8111-111111111111',
  emailLinked: '22222222-2222-4222-8222-222222222222',
  anonymous: '33333333-3333-4333-8333-333333333333',
  missing: '44444444-4444-4444-8444-444444444444',
}

const emailSelector = (email: string) => NewsletterUnsubscribeSelector.cases.Email.make({ email })

const tokenSelector = (token: string) => NewsletterUnsubscribeSelector.cases.Token.make({ token })

const fixture = async () => {
  const resource = await createMigratedD1Database()
  const db = makeDatabaseClient(resource.database)
  const clock = reminderClock(1_800_000_000_000)

  const layer = NewsletterUnsubscribeServiceLayer.pipe(
    Layer.provide(Layer.merge(DatabaseLayer(resource.database), clock.layer)),
  )

  const unsubscribe = (selector: NewsletterUnsubscribeSelector) =>
    Effect.runPromise(
      withTestLayer(
        Effect.flatMap(NewsletterUnsubscribeService, (service) => service.unsubscribe(selector)),
        layer,
      ),
    )

  const fail = (selector: NewsletterUnsubscribeSelector) =>
    Effect.runPromise(
      withTestLayer(
        Effect.flip(
          Effect.flatMap(NewsletterUnsubscribeService, (service) => service.unsubscribe(selector)),
        ),
        layer,
      ),
    )

  return { ...resource, db, clock, unsubscribe, fail }
}

test('email and token selectors share guarded transition, fallback lookup and linked preference propagation', async () => {
  await using f = await fixture()
  await f.db.insert(user).values([
    { id: 'token-user', name: 'Token User', email: 'token-user@example.test' },
    { id: 'email-user', name: 'Email User', email: 'email-user@example.test' },
  ])
  await f.db.insert(newsletterSubscribersTable).values([
    {
      email: 'token-linked@example.test',
      userId: 'token-user',
      unsubscribeToken: tokens.tokenLinked,
    },
    {
      email: 'email-linked@example.test',
      userId: 'email-user',
      unsubscribeToken: tokens.emailLinked,
    },
    { email: 'anonymous@example.test', unsubscribeToken: tokens.anonymous },
  ])

  const tokenAt = new Date(f.clock.now())
  expect(await f.unsubscribe(tokenSelector(tokens.tokenLinked))).toEqual({
    transitioned: true,
    subscriber: { email: 'token-linked@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'token-linked@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(tokenAt)
  expect(
    (
      await f.db
        .select()
        .from(userEmailPreferencesTable)
        .where(eq(userEmailPreferencesTable.userId, 'token-user'))
    )[0],
  ).toMatchObject({
    globalUnsubscribe: true,
    mixReleaseEnabled: false,
    promotionalEnabled: false,
    systemEnabled: false,
  })

  f.clock.advance(5_000)
  expect(await f.unsubscribe(tokenSelector(tokens.tokenLinked))).toEqual({
    transitioned: false,
    subscriber: { email: 'token-linked@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'token-linked@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(tokenAt)

  await f.db
    .update(userEmailPreferencesTable)
    .set({
      globalUnsubscribe: false,
      mixReleaseEnabled: true,
      promotionalEnabled: true,
      systemEnabled: true,
    })
    .where(eq(userEmailPreferencesTable.userId, 'token-user'))
  f.clock.advance(5_000)
  expect(await f.unsubscribe(tokenSelector(tokens.tokenLinked))).toEqual({
    transitioned: false,
    subscriber: { email: 'token-linked@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(userEmailPreferencesTable)
        .where(eq(userEmailPreferencesTable.userId, 'token-user'))
    )[0]?.globalUnsubscribe,
  ).toBe(true)

  const emailAt = new Date(f.clock.now())
  expect(await f.unsubscribe(emailSelector('email-linked@example.test'))).toEqual({
    transitioned: true,
    subscriber: { email: 'email-linked@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'email-linked@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(emailAt)
  expect(
    (
      await f.db
        .select()
        .from(userEmailPreferencesTable)
        .where(eq(userEmailPreferencesTable.userId, 'email-user'))
    )[0]?.globalUnsubscribe,
  ).toBe(true)

  f.clock.advance(5_000)
  expect(await f.unsubscribe(emailSelector('email-linked@example.test'))).toEqual({
    transitioned: false,
    subscriber: { email: 'email-linked@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'email-linked@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(emailAt)

  const preferenceCount = await f.db.$count(userEmailPreferencesTable)
  expect(await f.unsubscribe(emailSelector('anonymous@example.test'))).toEqual({
    transitioned: true,
    subscriber: { email: 'anonymous@example.test' },
  })
  expect(await f.db.$count(userEmailPreferencesTable)).toBe(preferenceCount)

  expect(await f.unsubscribe(emailSelector('missing@example.test'))).toEqual({
    transitioned: false,
    subscriber: null,
  })
  expect(await f.unsubscribe(tokenSelector(tokens.missing))).toEqual({
    transitioned: false,
    subscriber: null,
  })
})

test('preference failures return typed DatabaseError and retry repairs without moving opt-outs', async () => {
  await using f = await fixture()
  await f.db.insert(user).values([
    { id: 'token-user', name: 'Token User', email: 'token-user@example.test' },
    { id: 'email-user', name: 'Email User', email: 'email-user@example.test' },
  ])
  await f.db.insert(newsletterSubscribersTable).values([
    {
      email: 'token-retry@example.test',
      userId: 'token-user',
      unsubscribeToken: tokens.tokenLinked,
    },
    {
      email: 'email-retry@example.test',
      userId: 'email-user',
      unsubscribeToken: tokens.emailLinked,
    },
  ])
  await f.db.insert(userEmailPreferencesTable).values({ userId: 'token-user' })

  const tokenAt = new Date(f.clock.now())
  await f.db.run(
    sql.raw(
      "CREATE TRIGGER reject_preferences BEFORE UPDATE ON user_email_preferences BEGIN SELECT RAISE(ABORT, 'fixture preferences failure'); END",
    ),
  )
  const tokenError = await f.fail(tokenSelector(tokens.tokenLinked))
  expect(tokenError._tag).toBe('DatabaseError')
  expect(tokenError).toMatchObject({
    operation: 'update',
    table: 'user_email_preferences',
  })
  expect(tokenError.message).toContain('Failed to propagate newsletter unsubscribe')
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'token-retry@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(tokenAt)
  expect(
    (
      await f.db
        .select()
        .from(userEmailPreferencesTable)
        .where(eq(userEmailPreferencesTable.userId, 'token-user'))
    )[0]?.globalUnsubscribe,
  ).toBe(false)
  await f.db.run(sql.raw('DROP TRIGGER reject_preferences'))
  f.clock.advance(5_000)
  expect(await f.unsubscribe(tokenSelector(tokens.tokenLinked))).toEqual({
    transitioned: false,
    subscriber: { email: 'token-retry@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'token-retry@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(tokenAt)
  expect(
    (
      await f.db
        .select()
        .from(userEmailPreferencesTable)
        .where(eq(userEmailPreferencesTable.userId, 'token-user'))
    )[0]?.globalUnsubscribe,
  ).toBe(true)

  const emailAt = new Date(f.clock.now())
  await f.db.run(
    sql.raw(
      "CREATE TRIGGER reject_preferences BEFORE INSERT ON user_email_preferences BEGIN SELECT RAISE(ABORT, 'fixture preferences failure'); END",
    ),
  )
  const emailError = await f.fail(emailSelector('email-retry@example.test'))
  expect(emailError._tag).toBe('DatabaseError')
  expect(emailError).toMatchObject({
    operation: 'update',
    table: 'user_email_preferences',
  })
  expect(emailError.message).toContain('Failed to propagate newsletter unsubscribe')
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'email-retry@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(emailAt)
  expect(
    await f.db
      .select()
      .from(userEmailPreferencesTable)
      .where(eq(userEmailPreferencesTable.userId, 'email-user')),
  ).toEqual([])
  await f.db.run(sql.raw('DROP TRIGGER reject_preferences'))
  f.clock.advance(5_000)
  expect(await f.unsubscribe(emailSelector('email-retry@example.test'))).toEqual({
    transitioned: false,
    subscriber: { email: 'email-retry@example.test' },
  })
  expect(
    (
      await f.db
        .select()
        .from(newsletterSubscribersTable)
        .where(eq(newsletterSubscribersTable.email, 'email-retry@example.test'))
    )[0]?.unsubscribedAt,
  ).toEqual(emailAt)
  expect(
    (
      await f.db
        .select()
        .from(userEmailPreferencesTable)
        .where(eq(userEmailPreferencesTable.userId, 'email-user'))
    )[0]?.globalUnsubscribe,
  ).toBe(true)
})

test('subscriber write failures return typed DatabaseError without exposing raw storage errors', async () => {
  await using f = await fixture()
  await f.db.$client.prepare('DROP TABLE newsletter_subscribers').run()
  const error = await f.fail(emailSelector('missing@example.test'))
  expect(error._tag).toBe('DatabaseError')
  expect(error).toMatchObject({
    operation: 'update',
    table: 'newsletter_subscribers',
  })
  expect(error.message).toContain('Failed to unsubscribe from newsletter')
  expect(JSON.stringify(error)).not.toContain('DROP TABLE')
})
