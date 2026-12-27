import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { View } from 'react-native'

import { LargeTitleHeader } from '@/components/LargeTitleHeader'
import { LoadingBlock } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { useShowsAtom } from '@/store/atoms/shows'
import { radii } from '@/theme/shape'

import { ShowLink } from './ShowLink'
import { usePullToRefresh } from './usePullToRefresh'

function ShowsLoading() {
  return (
    <View
      accessible
      accessibilityRole='progressbar'
      accessibilityLabel='Loading'
      style={{ gap: 8 }}>
      <LoadingBlock height={96} radius={radii.card} />
      <LoadingBlock height={96} radius={radii.card} />
      <LoadingBlock height={96} radius={radii.card} />
    </View>
  )
}

export function ShowsScreen() {
  const atom = useShowsAtom()
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  const pull = usePullToRefresh(AsyncResult.isWaiting(result), refresh)

  return (
    <ScrollScreen {...pull}>
      <LargeTitleHeader title='Shows' />
      <View style={{ gap: 8 }}>
        <OfflineBanner onRetry={refresh} />
        <ResultView result={result} onRetry={refresh} loading={<ShowsLoading />}>
          {(shows) =>
            shows.length > 0 ? (
              shows.map((show) => <ShowLink key={show.id} show={show} />)
            ) : (
              <EmptyState title='No shows yet' />
            )
          }
        </ResultView>
      </View>
    </ScrollScreen>
  )
}
