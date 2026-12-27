import { randomUUID } from 'expo-crypto'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { deleteReminder, type LoadedReminders, type Reminder } from '@/api/reminders'
import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { Button } from '@/components/Button'
import { ListRow } from '@/components/ListRow'
import { EmptyState } from '@/components/MessageState'
import { OverflowMenu } from '@/components/OverflowMenu'
import { SectionTitle } from '@/components/SectionTitle'
import { routes } from '@/navigation/routes'
import type { Session } from '@/store/useSession'

import { AccountDataView } from './AccountDataView'
import { confirmRemoval } from './confirmRemoval'
import { openMusic } from './openMusic'
import { longDate, shortDate } from './reminderDate'
import { canChange, groupReminders } from './reminderGroups'
import type { useAccountData } from './useAccountData'

type RemindersData = ReturnType<typeof useAccountData<LoadedReminders>>

const withoutReminder =
  (id: string) =>
  (loaded: LoadedReminders): LoadedReminders => ({
    ...loaded,
    reminders: loaded.reminders.filter((reminder) => reminder.id !== id),
  })

export const removeReminder = (
  { commit }: Pick<RemindersData, 'commit'>,
  { token }: Session,
  reminder: Reminder,
  onRemoved?: () => void,
) =>
  confirmRemoval({
    title: 'Delete this reminder?',
    detail: `You will not get an email about ${reminder.musicTitle}.`,
    action: 'Delete',
    onConfirm: () => {
      commit({
        key: reminder.id,
        apply: withoutReminder(reminder.id),
        request: deleteReminder(token, reminder, randomUUID()),
      })
      onRemoved?.()
    },
  })

const useEditReminder = () => {
  const router = useRouter()

  return ({ id }: Reminder) => router.push({ pathname: routes.newReminder, params: { id } })
}

function ReminderArtwork({ reminder }: { readonly reminder: Reminder }) {
  return <Artwork slug={reminder.id} thumbnailUrl={reminder.albumCoverUrl} size={48} />
}

function UpcomingRow({ reminder, now }: { readonly reminder: Reminder; readonly now: Date }) {
  const edit = useEditReminder()
  const { musicTitle, artistName } = reminder
  const date = new Date(reminder.reminderDate)

  return (
    <ListRow
      title={musicTitle}
      detail={artistName}
      leading={<ReminderArtwork reminder={reminder} />}
      trailing={
        <AppText variant='supporting' tone='dim'>
          {shortDate(date, now)}
        </AppText>
      }
      accessibilityLabel={`${musicTitle}, ${artistName}, ${longDate(date)}. ${canChange(reminder) ? 'Edit reminder' : 'Open link'}`}
      onPress={() => (canChange(reminder) ? edit(reminder) : openMusic(reminder.musicUrl))}
    />
  )
}

function OutNowRow({
  reminder,
  onRemove,
}: {
  readonly reminder: Reminder
  readonly onRemove: () => void
}) {
  const edit = useEditReminder()
  const { musicTitle, artistName, musicUrl } = reminder

  const row = (
    <ListRow
      title={musicTitle}
      detail={artistName}
      leading={<ReminderArtwork reminder={reminder} />}
      trailing={
        <AppText variant='supporting' tone='dim'>
          Open
        </AppText>
      }
      accessibilityLabel={`Open ${musicTitle}, ${artistName}`}
      onPress={() => openMusic(musicUrl)}
    />
  )

  if (!canChange(reminder)) return row

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1 }}>{row}</View>
      <OverflowMenu
        label={`More for ${musicTitle}`}
        items={[
          { title: 'Edit reminder', onPress: () => edit(reminder) },
          { title: 'Delete reminder', destructive: true, onPress: onRemove },
        ]}
      />
    </View>
  )
}

function ReminderSections({
  loaded,
  onRemove,
}: {
  readonly loaded: LoadedReminders
  readonly onRemove: (reminder: Reminder) => void
}) {
  const router = useRouter()
  const { upcoming, outNow } = groupReminders(loaded)
  const now = new Date(loaded.loadedAt)

  if (upcoming.length === 0 && outNow.length === 0)
    return (
      <EmptyState
        title='No reminders yet'
        detail='Add a release you are waiting for and get an email on the day.'>
        <Button
          label='Add a reminder'
          variant='primary'
          onPress={() => router.push(routes.newReminder)}
        />
      </EmptyState>
    )

  return (
    <View>
      {upcoming.map((reminder) => (
        <UpcomingRow key={reminder.id} reminder={reminder} now={now} />
      ))}
      {outNow.length > 0 ? <SectionTitle>Out now</SectionTitle> : null}
      {outNow.map((reminder) => (
        <OutNowRow key={reminder.id} reminder={reminder} onRemove={() => onRemove(reminder)} />
      ))}
    </View>
  )
}

export function RemindersPanel({
  session,
  reminders,
}: {
  readonly session: Session
  readonly reminders: RemindersData
}) {
  return (
    <AccountDataView data={reminders.data} onRetry={reminders.refresh}>
      {(loaded) => (
        <ReminderSections
          loaded={loaded}
          onRemove={(reminder) => removeReminder(reminders, session, reminder)}
        />
      )}
    </AccountDataView>
  )
}
