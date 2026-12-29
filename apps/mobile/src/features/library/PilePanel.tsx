import { useRouter } from 'expo-router'
import { View } from 'react-native'

import type { PileEntry } from '@/api/pile'
import { Button } from '@/components/Button'
import { ListRow } from '@/components/ListRow'
import { EmptyState } from '@/components/MessageState'
import { SectionTitle } from '@/components/SectionTitle'
import { Symbol } from '@/components/Symbol'
import { routes } from '@/navigation/routes'
import { useThemeColors } from '@/theme/colors'

import type { AccountData } from './accountData'
import { AccountDataView } from './AccountDataView'
import { platformName } from './platformName'

function PileRow({ entry }: { readonly entry: PileEntry }) {
  const router = useRouter()
  const colors = useThemeColors()
  const { id, title, platform, status } = entry
  const name = platformName(platform)
  const listening = status === 'listening' ? 'Listening' : null
  const detail = [name, listening].filter(Boolean).join(', ')

  return (
    <ListRow
      title={title}
      detail={detail}
      accessibilityLabel={[title, detail, status === 'listened' ? 'Listened' : null]
        .filter(Boolean)
        .join(', ')}
      trailing={
        status === 'listened' ? <Symbol name='check' size={16} color={colors.dim} /> : undefined
      }
      onPress={() => router.push(routes.pileEntry(id))}
    />
  )
}

function PileSections({ entries }: { readonly entries: ReadonlyArray<PileEntry> }) {
  const router = useRouter()

  if (entries.length === 0)
    return (
      <EmptyState
        title='Your pile is empty'
        detail='Keep mixes from YouTube, SoundCloud, Mixcloud and Spotify here until you have time for them.'>
        <Button
          label='Add a mix'
          variant='primary'
          onPress={() => router.push(routes.newPileEntry)}
        />
      </EmptyState>
    )

  const waiting = entries.filter(({ status }) => status !== 'listened')
  const listened = entries.filter(({ status }) => status === 'listened')

  return (
    <View>
      {waiting.map((entry) => (
        <PileRow key={entry.id} entry={entry} />
      ))}
      {listened.length > 0 ? <SectionTitle>Listened</SectionTitle> : null}
      {listened.map((entry) => (
        <PileRow key={entry.id} entry={entry} />
      ))}
    </View>
  )
}

export function PilePanel({
  pile,
}: {
  readonly pile: {
    readonly data: AccountData<ReadonlyArray<PileEntry>>
    readonly refresh: () => void
  }
}) {
  return (
    <AccountDataView data={pile.data} onRetry={pile.refresh}>
      {(entries) => <PileSections entries={entries} />}
    </AccountDataView>
  )
}
