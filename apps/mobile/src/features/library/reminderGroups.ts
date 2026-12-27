import type { LoadedReminders, Reminder } from '@/api/reminders'

const time = (reminder: Reminder) => Date.parse(reminder.reminderDate)

/** The server refuses changes once an email may have been sent. */
export const canChange = ({ dispatchState, isSent, status, commandRevision }: Reminder) =>
  dispatchState === 'open' &&
  !isSent &&
  status !== 'sent' &&
  commandRevision < Number.MAX_SAFE_INTEGER

export const groupReminders = ({ reminders, loadedAt }: LoadedReminders) => {
  const current = reminders.filter(({ dispatchState }) => dispatchState !== 'cancelled')
  const isWaiting = (reminder: Reminder) => time(reminder) > loadedAt

  return {
    upcoming: current.filter(isWaiting).sort((a, b) => time(a) - time(b)),
    outNow: current.filter((reminder) => !isWaiting(reminder)).sort((a, b) => time(b) - time(a)),
  }
}
