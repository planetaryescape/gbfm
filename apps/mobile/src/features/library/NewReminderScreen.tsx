import { useLocalSearchParams, useRouter } from 'expo-router'

import { EmptyState } from '@/components/MessageState'
import { SignInPrompt } from '@/components/SignInPrompt'
import { useSession, type Session } from '@/store/useSession'

import { AccountDataView } from './AccountDataView'
import { FormScreen } from './FormScreen'
import { remindersData } from './libraryData'
import { ReminderForm } from './ReminderForm'
import { canChange } from './reminderGroups'
import { removeReminder } from './RemindersPanel'
import { useAccountData } from './useAccountData'

function EditReminder({ session, id }: { readonly session: Session; readonly id: string }) {
  const router = useRouter()
  const reminders = useAccountData(remindersData, session)

  return (
    <AccountDataView data={reminders.data} onRetry={reminders.refresh}>
      {(loaded) => {
        const reminder = loaded.reminders.find((item) => item.id === id)

        return reminder && canChange(reminder) ? (
          <ReminderForm
            key={`${reminder.id}:${reminder.commandRevision}`}
            session={session}
            reminder={reminder}
            onSaved={() => void reminders.reload()}
            onDelete={() => removeReminder(reminders, session, reminder, () => router.back())}
          />
        ) : (
          <FormScreen>
            <EmptyState
              title='This reminder cannot be edited'
              detail='It may have been removed or its email may already be on the way.'
            />
          </FormScreen>
        )
      }}
    </AccountDataView>
  )
}

export function NewReminderScreen() {
  const session = useSession()
  const { id } = useLocalSearchParams<{ id?: string }>()

  if (!session)
    return (
      <FormScreen>
        <SignInPrompt
          title='Save a reminder'
          detail='Sign in to get an email when it is time to listen.'
        />
      </FormScreen>
    )

  return id ? (
    <EditReminder key={session.identity} session={session} id={id} />
  ) : (
    <CreateReminder key={session.identity} session={session} />
  )
}

function CreateReminder({ session }: { readonly session: Session }) {
  const reminders = useAccountData(remindersData, session)

  return <ReminderForm session={session} reminder={null} onSaved={() => void reminders.reload()} />
}
