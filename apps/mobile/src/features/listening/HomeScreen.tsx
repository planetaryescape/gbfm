import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AccountButton } from '@/components/AccountButton'
import { Button } from '@/components/Button'
import { DraftMixesSection } from '@/components/Home/DraftMixesSection'
import { EditorialSection } from '@/components/Home/EditorialSection'
import { FeaturedMixCard } from '@/components/Home/FeaturedMixCard'
import { FeaturedMixSkeleton } from '@/components/Home/FeaturedMixSkeleton'
import { ShowsSection } from '@/components/Home/ShowsSection'
import { Screen } from '@/components/Screen'
import { Wordmark } from '@/components/Wordmark'
import { useOptionalJourneys } from '@/observability/context'
import { editorialSummariesAtom } from '@/store/atoms/editorials'
import { useDraftMixesAtom, useFeaturedMixAtom } from '@/store/atoms/featured-mix'
import { useShowsAtom } from '@/store/atoms/shows'
import { useAuthStore } from '@/store/auth'
import { useThemeColors } from '@/theme/colors'

let appBootTracked = false

export function HomeScreen() {
  const featuredMixAtom = useFeaturedMixAtom()
  const draftMixesAtom = useDraftMixesAtom()
  const showsAtom = useShowsAtom()
  const result = useAtomValue(featuredMixAtom)
  const refreshMix = useAtomRefresh(featuredMixAtom)
  const refreshDraftMixes = useAtomRefresh(draftMixesAtom)
  const refreshEditorials = useAtomRefresh(editorialSummariesAtom)
  const refreshShows = useAtomRefresh(showsAtom)
  const { loadAndPlay, togglePlayback, track, isPlaying, isBuffering, isLoaded } = useNowPlaying()
  const router = useRouter()
  const colors = useThemeColors()
  const user = useAuthStore((state) => state.user)
  const journeys = useOptionalJourneys()

  const refreshAll = () => {
    refreshMix()
    refreshDraftMixes()
    refreshEditorials()
    refreshShows()
  }

  const bootFinishRef = useRef<
    ((outcome: 'succeeded' | 'failed' | 'canceled' | 'empty') => void) | null
  >(null)

  const homeLoadFinishRef = useRef<
    ((outcome: 'succeeded' | 'failed' | 'canceled' | 'empty') => void) | null
  >(null)

  useEffect(() => {
    if (!appBootTracked) {
      appBootTracked = true
      bootFinishRef.current = journeys.start('app.boot')
    }

    homeLoadFinishRef.current = journeys.start('home.load')

    return () => {
      bootFinishRef.current?.('canceled')
      bootFinishRef.current = null
      homeLoadFinishRef.current?.('canceled')
      homeLoadFinishRef.current = null
    }
  }, [journeys])

  useEffect(() => {
    if (AsyncResult.isSuccess(result)) {
      const outcome = result.value ? 'succeeded' : 'empty'
      bootFinishRef.current?.(outcome)
      bootFinishRef.current = null
      homeLoadFinishRef.current?.(outcome)
      homeLoadFinishRef.current = null
    } else if (AsyncResult.isFailure(result)) {
      bootFinishRef.current?.('failed')
      bootFinishRef.current = null
      homeLoadFinishRef.current?.('failed')
      homeLoadFinishRef.current = null
    }
  }, [result])

  const mix = AsyncResult.isSuccess(result) ? result.value : null
  const isThisMix = mix !== null && track?.id === mix.id
  const isThisMixPlaying = isThisMix && isPlaying
  const isThisMixLoading = isThisMix && (isBuffering || !isLoaded)

  const handlePlay = () => {
    if (!mix) return

    if (track?.id === mix.id) {
      togglePlayback()

      return
    }

    loadAndPlay(mix)
    router.push('/now-playing')
  }

  return (
    <Screen>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingTop: 4, paddingBottom: 28, gap: 20 }}
        refreshControl={
          <RefreshControl
            refreshing={AsyncResult.isSuccess(result) && AsyncResult.isWaiting(result)}
            onRefresh={refreshAll}
            tintColor={colors.accent}
          />
        }>
        <View
          style={{
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}>
          <Wordmark />
          <AccountButton />
        </View>

        {AsyncResult.isSuccess(result) ? (
          <FeaturedMixCard
            mix={mix}
            isPlaying={isThisMixPlaying}
            isCurrent={isThisMix}
            isLoading={isThisMixLoading}
            onPressPlay={handlePlay}
            onRetry={refreshMix}
          />
        ) : AsyncResult.isInitial(result) || AsyncResult.isWaiting(result) ? (
          <FeaturedMixSkeleton />
        ) : (
          <FeaturedMixCard
            mix={null}
            isPlaying={false}
            isCurrent={false}
            isLoading={false}
            onPressPlay={handlePlay}
            onRetry={refreshMix}
          />
        )}

        <DraftMixesSection atom={draftMixesAtom} />

        <EditorialSection />

        <ShowsSection atom={showsAtom} />

        {user ? (
          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.muted, fontWeight: '600', fontSize: 12 }}>Your music</Text>
            <Button label='Music reminders' onPress={() => router.push('/music-reminders')} />
          </View>
        ) : null}
      </ScrollView>
    </Screen>
  )
}
