import { useAtomValue } from '@effect/atom-react'
import { randomUUID } from 'expo-crypto'
import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useRef, useState } from 'react'

import type { MusicDetails } from '@/api/musicDetails'
import { createReminder, updateReminder, type Reminder } from '@/api/reminders'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { TextField } from '@/components/TextField'
import { haptics } from '@/feedback/haptics'
import { useAuthStore } from '@/store/auth'
import type { Session } from '@/store/useSession'

import { FormActions, FormScreen } from './FormScreen'
import { remindersData } from './libraryData'
import { MusicDetailsCard, MusicDetailsInputs, MusicDetailsLoading } from './MusicDetailsField'
import { musicLinkFrom } from './musicLink'
import { openMusic } from './openMusic'
import { ReminderDateField } from './ReminderDateField'
import {
  initialReminderDate,
  isPastReminderDate,
  reminderInputFrom,
  requestFor,
  type ReminderInput,
  type ReminderRequest,
} from './reminderInput'
import { useAccountData } from './useAccountData'
import { useLibraryFailure } from './useLibraryFailure'
import { useMusicDetails } from './useMusicDetails'
import { useSubmit } from './useSubmit'

const noDetails: MusicDetails = { title: '', artist: '', artworkUrl: null }

const detailsOf = ({ musicTitle, artistName, albumCoverUrl }: Reminder): MusicDetails => ({
  title: musicTitle,
  artist: artistName,
  artworkUrl: albumCoverUrl,
})

const sendReminder = (
  { token }: Session,
  reminder: Reminder | null,
  { requestId, input }: ReminderRequest,
) =>
  reminder
    ? updateReminder(token, reminder.id, {
        ...input,
        reminderDate:
          new Date(input.reminderDate).getTime() === new Date(reminder.reminderDate).getTime()
            ? undefined
            : input.reminderDate,
        requestId,
        expectedRevision: reminder.commandRevision,
        albumCoverUrl: input.albumCoverUrl ?? null,
        notes: input.notes ?? null,
      })
    : createReminder(token, { ...input, requestId })

export function ReminderForm({
  session,
  reminder,
  onSaved,
  onDelete,
}: {
  readonly session: Session
  readonly reminder: Reminder | null
  readonly onSaved: () => void
  readonly onDelete?: () => void
}) {
  const router = useRouter()
  const params = useLocalSearchParams<{ url?: string }>()
  const verified = useAuthStore(({ user }) => user?.verified ?? true)
  const showFailure = useLibraryFailure()
  const reminders = useAccountData(remindersData, session)
  const { busy: sending, submit } = useSubmit(session)
  const changing = useAtomValue(reminders.data.busyKeys).has(reminder?.id ?? '')
  const busy = sending || changing
  const lastRequest = useRef<ReminderRequest | null>(null)
  const [text, setText] = useState(reminder?.musicUrl ?? params.url ?? '')
  const [typed, setTyped] = useState<MusicDetails | null>(null)
  const savedDate = reminder ? new Date(reminder.reminderDate) : null
  const [date, setDate] = useState(() => initialReminderDate(savedDate, new Date()))
  const [dateError, setDateError] = useState<string | null>(null)
  const [notes, setNotes] = useState(reminder?.notes ?? '')

  const link = musicLinkFrom(text)
  const saved = reminder && link === reminder.musicUrl ? detailsOf(reminder) : null
  const { found, looking } = useMusicDetails(saved ? null : link)
  const filled = saved ?? found
  const details = typed ?? filled ?? noDetails
  const input = reminderInputFrom({ link: text, details, date, notes })

  const save = (next: ReminderInput) => {
    if (isPastReminderDate(date, new Date(), savedDate)) {
      setDateError('Choose a time that has not passed.')

      return
    }

    const request = requestFor(lastRequest.current, next, randomUUID)
    lastRequest.current = request

    const finish = () => {
      void haptics.success()
      router.back()
    }

    if (reminder) {
      reminders.commit({
        key: reminder.id,
        apply: (loaded) => ({
          ...loaded,
          reminders: loaded.reminders.map((item) =>
            item.id === reminder.id
              ? {
                  ...item,
                  ...next,
                  albumCoverUrl: next.albumCoverUrl ?? null,
                  notes: next.notes ?? null,
                }
              : item,
          ),
        }),
        request: sendReminder(session, reminder, request),
        onSaved: finish,
      })

      return
    }

    submit(sendReminder(session, reminder, request), {
      onSuccess: () => {
        onSaved()
        finish()
      },
      onFailure: showFailure,
    })
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: reminder ? 'Edit reminder' : 'New reminder' }} />
      <FormActions
        canSave={input !== null}
        busy={busy}
        onCancel={() => router.back()}
        onSave={() => {
          if (input) save(input)
        }}
      />
      <TextField
        label='Link'
        value={text}
        onChangeText={(value) => {
          setText(value)
          setTyped(null)
        }}
        placeholder='Paste a link to the music'
        autoCapitalize='none'
        autoCorrect={false}
        autoFocus={reminder === null}
        keyboardType='url'
        textContentType='URL'
        maxLength={4096}
        error={text.trim() && !link ? 'Paste a full link, such as open.spotify.com/album/…' : null}
      />
      {looking && !typed ? (
        <MusicDetailsLoading />
      ) : link && filled?.title && filled.artist && !typed ? (
        <MusicDetailsCard link={link} details={filled} onEdit={() => setTyped(filled)} />
      ) : link || typed ? (
        <MusicDetailsInputs details={details} onChange={setTyped} />
      ) : null}
      <ReminderDateField
        date={date}
        error={dateError}
        onChange={(next) => {
          setDate(next)
          setDateError(null)
        }}
      />
      <TextField
        label='Notes'
        value={notes}
        onChangeText={setNotes}
        placeholder='Optional'
        maxLength={2000}
        multiline
      />
      <AppText variant='supporting' tone='dim'>
        {verified
          ? 'We send you an email at this time.'
          : 'Verify your email address first, or this reminder cannot be sent.'}
      </AppText>
      {reminder ? (
        <Button label='Open link' role='link' onPress={() => openMusic(reminder.musicUrl)} />
      ) : null}
      {onDelete ? (
        <Button label='Delete reminder' variant='destructive' disabled={busy} onPress={onDelete} />
      ) : null}
    </FormScreen>
  )
}
