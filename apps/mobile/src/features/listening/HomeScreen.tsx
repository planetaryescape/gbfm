import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { View } from 'react-native'

import { AccountButton } from '@/components/AccountButton'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { Wordmark } from '@/components/Wordmark'
import { editorialSummariesAtom } from '@/store/atoms/editorials'
import { useDraftMixesAtom } from '@/store/atoms/featured-mix'
import { mixesAtom } from '@/store/atoms/mixes'
import { useShowsAtom } from '@/store/atoms/shows'

import { DraftMixes } from './DraftMixes'
import { HomeEditorial } from './HomeEditorial'
import { HomeMixes, HomeMixesLoading } from './HomeMixes'
import { HomeShows } from './HomeShows'
import { useHomeJourneys } from './useHomeJourneys'
import { usePullToRefresh } from './usePullToRefresh'

export function HomeScreen() {
  const draftMixesAtom = useDraftMixesAtom()
  const showsAtom = useShowsAtom()
  const mixes = useAtomValue(mixesAtom)
  const drafts = useAtomValue(draftMixesAtom)
  const shows = useAtomValue(showsAtom)
  const editorials = useAtomValue(editorialSummariesAtom)
  const refreshMixes = useAtomRefresh(mixesAtom)
  const refreshDrafts = useAtomRefresh(draftMixesAtom)
  const refreshShows = useAtomRefresh(showsAtom)
  const refreshEditorials = useAtomRefresh(editorialSummariesAtom)

  useHomeJourneys(mixes)

  const refreshAll = () => {
    refreshMixes()
    refreshDrafts()
    refreshShows()
    refreshEditorials()
  }

  const pull = usePullToRefresh(
    AsyncResult.isWaiting(mixes) ||
      AsyncResult.isWaiting(drafts) ||
      AsyncResult.isWaiting(shows) ||
      AsyncResult.isWaiting(editorials),
    refreshAll,
  )

  return (
    <ScrollScreen hasHeader={false} {...pull}>
      <View
        style={{
          minHeight: 44,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 12,
        }}>
        <Wordmark />
        <AccountButton />
      </View>
      <OfflineBanner onRetry={refreshAll} />
      <ResultView result={mixes} onRetry={refreshMixes} loading={<HomeMixesLoading />}>
        {(items) => <HomeMixes mixes={items} shows={AsyncResult.getOrElse(shows, () => [])} />}
      </ResultView>
      <DraftMixes result={drafts} onRetry={refreshDrafts} />
      <HomeShows result={shows} onRetry={refreshShows} />
      <HomeEditorial result={editorials} onRetry={refreshEditorials} />
    </ScrollScreen>
  )
}
