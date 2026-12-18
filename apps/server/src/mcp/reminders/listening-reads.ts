import { and, eq, sql } from 'drizzle-orm'
import { Effect, Schema } from 'effect'

import { Database } from '@/db/layer'
import {
  musicReminder,
  reminderAllowsCommands,
  reminderDeliveryHolds,
} from '@/db/music-reminder.schema'
import { isListeningRoomClient } from '@/lib/listening-room-client'
import { McpAuthorization } from '@/mcp/authorization'
import { McpToolError } from '@/mcp/contracts'
import { loadReminderRecipient } from '@/services/reminder-eligibility'

import {
  ListListeningRemindersInput,
  ListeningReminder,
  ListeningReminderPage,
  MusicReminderSummary,
} from './contracts'
import { listeningReminderCursor } from './listening-cursor'

const Row = Schema.Struct({
  ...MusicReminderSummary.fields,
  reminderDate: Schema.Date,
  musicUrl: ListeningReminder.fields.musicUrl,
  artworkUrl: ListeningReminder.fields.artworkUrl,
  sourceClientId: Schema.NullOr(Schema.NonEmptyString),
  deliveryHold: Schema.NullOr(Schema.Literals(reminderDeliveryHolds)),
})

const unavailable = () =>
  new McpToolError({ code: 'unavailable', message: 'Listening reminders are unavailable.' })

const denied = () => new McpToolError({ code: 'access_denied', message: 'MCP access denied.' })

const filterByView = {
  upcoming: sql`${musicReminder.isSent} = 0 AND ${musicReminder.dispatchState} != 'cancelled'`,
  sent: sql`${musicReminder.isSent} = 1 AND ${musicReminder.dispatchState} != 'cancelled'`,
  cancelled: sql`${musicReminder.dispatchState} = 'cancelled'`,
}

const deliveryState = (
  row: typeof Row.Type,
  eligibility: typeof ListeningReminderPage.Type.deliveryEligibility,
): typeof ListeningReminder.Type.delivery => {
  if (row.dispatchState === 'cancelled') return { state: 'cancelled' }

  if (row.isSent) return { state: 'sent' }

  if (row.deliveryHold !== null) return { state: 'paused', reason: row.deliveryHold }

  if (row.dispatchState === 'open' && row.sourceClientId !== null && eligibility !== 'allowed')
    return { state: 'paused', reason: eligibility }

  if (row.status === 'failed') return { state: 'failed' }

  if (row.status === 'processing' || row.dispatchState === 'fenced') return { state: 'sending' }

  return { state: 'scheduled' }
}

export const listListeningReminders = Effect.fn('ReminderReadService.listListening')(function* (
  raw: typeof ListListeningRemindersInput.Type,
) {
  const authorization = yield* McpAuthorization
  const db = yield* Database

  const actor = yield* authorization
    .listener(['reminders:read'])
    .pipe(
      Effect.mapError((error) => new McpToolError({ code: error.code, message: error.message })),
    )

  if (!actor.grantId) return yield* denied()

  const input = yield* Schema.decodeUnknownEffect(ListListeningRemindersInput, {
    onExcessProperty: 'error',
  })(raw).pipe(
    Effect.mapError(
      () =>
        new McpToolError({ code: 'invalid_input', message: 'Invalid listening reminder view.' }),
    ),
  )

  const limit = input.limit ?? 20
  const cursor = listeningReminderCursor(actor.grantId, actor.clientId, actor.userId, input.view)
  const after = input.cursor === undefined ? null : yield* cursor.decode(input.cursor)

  const recipient = yield* loadReminderRecipient(actor.userId).pipe(Effect.mapError(unavailable))

  if (!recipient || recipient.eligibility === 'account_unavailable') return yield* denied()
  const deliveryEligibility = recipient.eligibility

  const rows = yield* Effect.tryPromise({
    try: () =>
      db
        .select({
          id: musicReminder.id,
          musicTitle: musicReminder.musicTitle,
          artistName: musicReminder.artistName,
          musicUrl: musicReminder.musicUrl,
          artworkUrl: musicReminder.albumCoverUrl,
          reminderDate: musicReminder.reminderDate,
          commandRevision: musicReminder.commandRevision,
          isSent: musicReminder.isSent,
          status: musicReminder.status,
          dispatchState: musicReminder.dispatchState,
          sourceClientId: musicReminder.sourceClientId,
          deliveryHold: musicReminder.deliveryHold,
        })
        .from(musicReminder)
        .where(
          and(
            eq(musicReminder.userId, actor.userId),
            filterByView[input.view],
            after
              ? sql`(${musicReminder.reminderDate}, ${musicReminder.id}) > (${Date.parse(after.reminderDate)}, ${after.id})`
              : undefined,
          ),
        )
        .orderBy(musicReminder.reminderDate, musicReminder.id)
        .limit(limit + 1),
    catch: unavailable,
  })

  const persisted = yield* Schema.decodeUnknownEffect(Schema.Array(Row))(rows.slice(0, limit)).pipe(
    Effect.mapError(unavailable),
  )

  const reminders: Array<typeof ListeningReminder.Type> = []
  const encoder = new TextEncoder()
  const isListeningClient = isListeningRoomClient(actor.clientId)
  let remainingBytes = 60 * 1024

  for (const row of persisted) {
    const canCancel = actor.scopes.includes('reminders:write') && reminderAllowsCommands(row)
    const requiresEligibility = isListeningClient || row.sourceClientId !== null

    const reminder: typeof ListeningReminder.Type = {
      id: row.id,
      title: row.musicTitle,
      artistName: row.artistName,
      musicUrl: row.musicUrl,
      artworkUrl: row.artworkUrl,
      reminderDate: row.reminderDate.toISOString(),
      commandRevision: row.commandRevision,
      delivery: deliveryState(row, deliveryEligibility),
      canReschedule: canCancel && (!requiresEligibility || deliveryEligibility === 'allowed'),
      canCancel,
    }

    remainingBytes -= encoder.encode(JSON.stringify(reminder)).byteLength + 1

    if (remainingBytes < 0) break
    reminders.push(reminder)
  }

  const last = reminders.at(-1)

  if (!last && rows.length > 0) return yield* unavailable()

  const nextCursor =
    last && rows.length > reminders.length
      ? yield* cursor.encode({ id: last.id, reminderDate: last.reminderDate })
      : null

  return yield* Schema.decodeUnknownEffect(ListeningReminderPage)({
    deliveryEligibility,
    reminders,
    nextCursor,
  }).pipe(Effect.mapError(unavailable))
})
