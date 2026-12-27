import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { Stack, useRouter } from 'expo-router'

import { Avatar } from '@/components/Avatar'
import { ListRow } from '@/components/ListRow'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { routes } from '@/navigation/routes'
import { djsAtom } from '@/store/atoms/djs'

import { mixCountLabel } from './mixCount'

export function DjsScreen() {
  const router = useRouter()
  const djs = useAtomValue(djsAtom)
  const refresh = useAtomRefresh(djsAtom)

  return (
    <>
      <Stack.Screen options={{ title: 'DJs' }} />
      <ScrollScreen>
        <OfflineBanner detail='This list may be out of date.' onRetry={refresh} />
        <ResultView result={djs} onRetry={refresh}>
          {(items) =>
            items.length > 0 ? (
              items.map(({ id, name, username, image, mixCount }) => (
                <ListRow
                  key={id}
                  title={name}
                  detail={mixCountLabel(mixCount)}
                  leading={<Avatar name={name} uri={image} size={45} />}
                  {...(username ? { onPress: () => router.push(routes.dj(username)) } : null)}
                />
              ))
            ) : (
              <EmptyState title='No DJs yet' />
            )
          }
        </ResultView>
      </ScrollScreen>
    </>
  )
}
