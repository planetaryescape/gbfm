import type { CreateMusicReminderInput } from '@gbfm/api/music-reminders'
import { Equal } from 'effect'

import type { MusicDetails } from '@/api/musicDetails'

import { musicLinkFrom } from './musicLink'

export type ReminderFields = {
  readonly link: string
  readonly details: MusicDetails
  readonly date: Date
  readonly notes: string
}

export type ReminderInput = Omit<CreateMusicReminderInput, 'requestId'>

export type ReminderRequest = { readonly requestId: string; readonly input: ReminderInput }

export const reminderInputFrom = ({
  link,
  details,
  date,
  notes,
}: ReminderFields): ReminderInput | null => {
  const musicUrl = musicLinkFrom(link)
  const musicTitle = details.title.trim()
  const artistName = details.artist.trim()

  if (!musicUrl || !musicTitle || !artistName || !Number.isFinite(date.getTime())) return null

  const input = { musicTitle, artistName, musicUrl, reminderDate: date.toISOString() }
  const trimmedNotes = notes.trim()
  const artworkUrl = details.artworkUrl?.trim()

  return {
    ...input,
    albumCoverUrl: artworkUrl ? artworkUrl : undefined,
    notes: trimmedNotes || undefined,
  }
}

/** Trying the same reminder again reuses its request ID, so a lost answer cannot add it twice. */
export const requestFor = (
  previous: ReminderRequest | null,
  input: ReminderInput,
  newId: () => string,
): ReminderRequest =>
  previous && Equal.equals(previous.input, input) ? previous : { requestId: newId(), input }

const FRIDAY = 5

/** Most records come out on a Friday, so a new reminder starts on the next one at 09:00. */
export const nextReleaseMorning = (now: Date): Date => {
  const days = (FRIDAY - now.getDay() + 7) % 7 || 7

  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 9)
}

export const initialReminderDate = (saved: Date | null, now: Date) =>
  saved && Number.isFinite(saved.getTime()) ? saved : nextReleaseMorning(now)

export const isPastReminderDate = (date: Date, now: Date, saved: Date | null) =>
  date.getTime() <= now.getTime() && (saved === null || date.getTime() !== saved.getTime())
