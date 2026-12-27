import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Stack, useRouter } from 'expo-router'

import { Avatar } from '@/components/Avatar'
import { ListRow } from '@/components/ListRow'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { routes } from '@/navigation/routes'
import { labelsAtom } from '@/store/atoms/labels'

export function LabelsScreen() {
  const router = useRouter()
  const labels = useAtomValue(labelsAtom)
  const refresh = useAtomRefresh(labelsAtom)

  return (
    <>
      <Stack.Screen options={{ title: 'Labels' }} />
      <ScrollScreen>
        <OfflineBanner detail='This list may be out of date.' onRetry={refresh} />
        <ResultView result={labels} onRetry={refresh}>
          {(items) =>
            items.length > 0 ? (
              items.map(({ id, slug, name, imageUrl }) => (
                <ListRow
                  key={id}
                  title={name}
                  leading={<Avatar name={name} uri={imageUrl} size={45} />}
                  onPress={() => router.push(routes.label(slug))}
                />
              ))
            ) : (
              <EmptyState title='No labels yet' />
            )
          }
        </ResultView>
      </ScrollScreen>
    </>
  )
}
