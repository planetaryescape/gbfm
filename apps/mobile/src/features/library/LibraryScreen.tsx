import { useAtomMount } from '@effect/atom-react'
import { Match } from 'effect'
import { useLocalSearchParams, useRouter } from 'expo-router'

import { LargeTitleHeader } from '@/components/LargeTitleHeader'
import { LoadingRows } from '@/components/LoadingRows'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ScrollScreen } from '@/components/ScrollScreen'
import { TextTabs } from '@/components/TextTabs'
import { useAuthReady } from '@/store/auth'
import { useSession, type Session } from '@/store/useSession'

import { AddButton } from './AddButton'
import { pileData, remindersData, savedMusicData } from './libraryData'
import { libraryTabFrom, libraryTabs } from './libraryTab'
import { PilePanel } from './PilePanel'
import { RemindersPanel } from './RemindersPanel'
import { SavedPanel } from './SavedPanel'
import { SignedOutLibrary } from './SignedOutLibrary'
import { useAccountData, useReloadOnFocus } from './useAccountData'

function SignedInLibrary({ session }: { readonly session: Session }) {
  const router = useRouter()
  const tab = libraryTabFrom(useLocalSearchParams<{ tab?: string }>().tab)
  const saved = useAccountData(savedMusicData, session)
  const pile = useAccountData(pileData, session)
  const reminders = useAccountData(remindersData, session)

  useAtomMount(saved.data.view)
  useAtomMount(pile.data.view)
  useAtomMount(reminders.data.view)
  useReloadOnFocus(saved.data, saved.reload)
  useReloadOnFocus(pile.data, pile.reload)
  useReloadOnFocus(reminders.data, reminders.reload)

  const { refresh, refreshing } = { saved, 'to-hear': pile, reminders }[tab]

  return (
    <ScrollScreen hasHeader={false} refreshing={refreshing} onRefresh={refresh}>
      <LargeTitleHeader title='Library' trailing={<AddButton tab={tab} />} />
      <TextTabs
        tabs={libraryTabs}
        selected={tab}
        onSelect={(value) => router.setParams({ tab: value })}
      />
      <OfflineBanner detail='Your library needs a connection.' onRetry={refresh} />
      {Match.value(tab).pipe(
        Match.when('saved', () => <SavedPanel saved={saved} />),
        Match.when('to-hear', () => <PilePanel pile={pile} />),
        Match.when('reminders', () => <RemindersPanel session={session} reminders={reminders} />),
        Match.exhaustive,
      )}
    </ScrollScreen>
  )
}

export function LibraryScreen() {
  const session = useSession()
  const ready = useAuthReady()

  if (session) return <SignedInLibrary key={session.identity} session={session} />

  return ready ? (
    <SignedOutLibrary />
  ) : (
    <ScrollScreen hasHeader={false}>
      <LargeTitleHeader title='Library' />
      <LoadingRows />
    </ScrollScreen>
  )
}
