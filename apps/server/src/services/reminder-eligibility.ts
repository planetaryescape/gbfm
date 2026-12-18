import { eq, sql, type SQL } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { user } from '@/db/auth.schema'
import { userEmailPreferencesTable } from '@/db/email.schema'
import { Database } from '@/db/layer'
import { DatabaseError } from '@/errors'

const eligibility = sql`CASE
  WHEN ${user.banned} IS NOT 0 THEN 'account_unavailable'
  WHEN ${user.emailVerified} IS NOT 1 OR trim(${user.email}) = '' THEN 'verify_email'
  WHEN ${userEmailPreferencesTable.globalUnsubscribe} = 1 THEN 'notifications_disabled'
  ELSE 'allowed' END`

const Recipient = Schema.Struct({
  email: Schema.String,
  name: Schema.String,
  eligibility: Schema.Literals([
    'allowed',
    'account_unavailable',
    'verify_email',
    'notifications_disabled',
  ]),
})

export const loadReminderRecipient = Effect.fn('ReminderEligibility.loadRecipient')(function* (
  userId: string,
) {
  const db = yield* Database

  const unavailable = () =>
    new DatabaseError({
      message: 'Reminder recipient eligibility unavailable.',
      operation: 'select',
      table: 'user',
    })

  const [row] = yield* Effect.tryPromise({
    try: () =>
      db
        .select({ email: user.email, name: user.name, eligibility })
        .from(user)
        .leftJoin(userEmailPreferencesTable, eq(user.id, userEmailPreferencesTable.userId))
        .where(eq(user.id, userId))
        .limit(1),
    catch: unavailable,
  })

  if (!row) return null

  return yield* Schema.decodeUnknownEffect(Recipient)(row).pipe(Effect.mapError(unavailable))
})

export const reminderEligibilitySql = (userId: string | SQL) =>
  sql`coalesce((
    SELECT ${eligibility}
    FROM ${user}
    LEFT JOIN ${userEmailPreferencesTable} ON ${userEmailPreferencesTable.userId} = ${user.id}
    WHERE ${user.id} = ${userId}
  ), 'account_unavailable')`
