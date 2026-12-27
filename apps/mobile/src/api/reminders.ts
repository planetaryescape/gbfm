import type {
  CreateMusicReminderInput,
  MusicReminderResponse,
  UpdateMusicReminderInput,
} from '@gbfm/api/music-reminders'
import { Clock, Effect, type Redacted } from 'effect'

import { signedInApi } from './client'
import { libraryRequest } from './libraryRequest'

export type Reminder = typeof MusicReminderResponse.Type

export type LoadedReminders = {
  readonly reminders: ReadonlyArray<Reminder>
  readonly loadedAt: number
}

const reminderClient = (token: Redacted.Redacted) => signedInApi('music-reminders', token)

export const loadReminders = Effect.fn('Reminders.load')(function* (token: Redacted.Redacted) {
  const { reminders } = yield* libraryRequest(
    Effect.flatMap(reminderClient(token), (client) => client.getMusicReminders()),
  )

  const loaded: LoadedReminders = { reminders, loadedAt: yield* Clock.currentTimeMillis }

  return loaded
})

export const createReminder = Effect.fn('Reminders.create')(
  (token: Redacted.Redacted, payload: CreateMusicReminderInput) =>
    libraryRequest(
      Effect.flatMap(reminderClient(token), (client) => client.createMusicReminder({ payload })),
    ),
)

export const updateReminder = Effect.fn('Reminders.update')(
  (token: Redacted.Redacted, id: string, payload: UpdateMusicReminderInput) =>
    libraryRequest(
      Effect.flatMap(reminderClient(token), (client) =>
        client.updateMusicReminder({ params: { id }, payload }),
      ),
    ),
)

export const deleteReminder = Effect.fn('Reminders.delete')(
  (token: Redacted.Redacted, reminder: Reminder, requestId: string) =>
    libraryRequest(
      Effect.flatMap(reminderClient(token), (client) =>
        client.deleteMusicReminder({
          params: { id: reminder.id },
          payload: { requestId, expectedRevision: reminder.commandRevision },
        }),
      ),
    ),
)
