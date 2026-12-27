import { useAtomValue } from '@effect/atom-react'
import { Stack, useRouter } from 'expo-router'
import { useState } from 'react'

import { deletePileEntry, editPileEntry, type PileEntry } from '@/api/pile'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/MessageState'
import { SettingsToggle } from '@/components/SettingsGroup'
import { SignInPrompt } from '@/components/SignInPrompt'
import { TextField } from '@/components/TextField'
import { TextTabs } from '@/components/TextTabs'
import { useSession, type Session } from '@/store/useSession'

import { AccountDataView } from './AccountDataView'
import { confirmRemoval } from './confirmRemoval'
import { FormActions, FormScreen } from './FormScreen'
import { pileData } from './libraryData'
import { openMusic } from './openMusic'
import { platformName } from './platformName'
import { useAccountData } from './useAccountData'

const statuses: ReadonlyArray<{ readonly value: PileEntry['status']; readonly label: string }> = [
  { value: 'to-listen', label: 'To hear' },
  { value: 'listening', label: 'Listening' },
  { value: 'listened', label: 'Listened' },
]

function EntryForm({ entry, session }: { readonly entry: PileEntry; readonly session: Session }) {
  const router = useRouter()
  const pile = useAccountData(pileData, session)
  const busy = useAtomValue(pile.data.busyKeys).has(entry.id)
  const [notes, setNotes] = useState(entry.notes)
  const [status, setStatus] = useState(entry.status)
  const [published, setPublished] = useState(entry.published)
  const changed = notes !== entry.notes || status !== entry.status || published !== entry.published
  const change = { notes, status, published }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'To hear' }} />
      <FormActions
        busy={busy}
        canSave={changed}
        onCancel={() => router.back()}
        onSave={() =>
          pile.commit({
            key: entry.id,
            apply: (entries) =>
              entries.map((item) => (item.id === entry.id ? { ...item, ...change } : item)),
            request: editPileEntry(session.token, entry, change),
            onSaved: () => router.back(),
          })
        }
      />
      <AppText variant='title'>{entry.title}</AppText>
      <AppText tone='dim'>{platformName(entry.platform)}</AppText>
      <Button
        label={`Open on ${platformName(entry.platform)}`}
        role='link'
        variant='primary'
        onPress={() => openMusic(entry.url)}
      />
      <AppText variant='section'>Status</AppText>
      <TextTabs tabs={statuses} selected={status} onSelect={setStatus} />
      <TextField
        label='Notes'
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={20000}
        placeholder='What would you like to remember?'
      />
      <SettingsToggle
        title='Publish this entry'
        value={published}
        onChange={setPublished}
        disabled={busy}
      />
      <AppText variant='supporting' tone='dim'>
        {published
          ? 'This entry and its notes can appear in public collections. Turn this off to keep both private.'
          : 'Only you can see this entry and its notes. Publishing makes both visible in public collections.'}
      </AppText>
      <Button
        label='Remove from your pile'
        variant='destructive'
        disabled={busy}
        onPress={() =>
          confirmRemoval({
            title: 'Remove this entry?',
            detail: `This removes ${entry.title} and its notes from your pile and collections.`,
            action: 'Remove',
            onConfirm: () => {
              pile.commit({
                key: entry.id,
                apply: (entries) => entries.filter((item) => item.id !== entry.id),
                request: deletePileEntry(session.token, entry),
              })
              router.back()
            },
          })
        }
      />
    </FormScreen>
  )
}

function SignedInEntry({ id, session }: { readonly id: string; readonly session: Session }) {
  const pile = useAccountData(pileData, session)

  return (
    <AccountDataView data={pile.data} onRetry={pile.refresh}>
      {(entries) => {
        const entry = entries.find((item) => item.id === id)

        return entry ? (
          <EntryForm key={`${id}:${entry.version}`} entry={entry} session={session} />
        ) : (
          <FormScreen>
            <EmptyState
              title='This entry is no longer in your pile'
              detail='It may have been removed on another device.'
            />
          </FormScreen>
        )
      }}
    </AccountDataView>
  )
}

export function PileEntryScreen({ id }: { readonly id: string }) {
  const session = useSession()

  return session ? (
    <SignedInEntry key={session.identity} id={id} session={session} />
  ) : (
    <FormScreen>
      <SignInPrompt
        title='Your listening pile'
        detail='Sign in to see this entry and your private notes.'
      />
    </FormScreen>
  )
}
