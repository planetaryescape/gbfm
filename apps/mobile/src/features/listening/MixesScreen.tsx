import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { Stack } from 'expo-router'
import { useMemo, useState } from 'react'
import { RefreshControl, SectionList, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Chip } from '@/components/Chip'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { groupByYear } from '@/music/groupByYear'
import { mixesAtom } from '@/store/atoms/mixes'
import { useShowsAtom } from '@/store/atoms/shows'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

import { MixLinkRow } from './MixLinkRow'
import { mixTags, withTag } from './mixTags'
import { TagFilter } from './TagFilter'
import { usePullToRefresh } from './usePullToRefresh'

export function MixesScreen() {
  const result = useAtomValue(mixesAtom)
  const refresh = useAtomRefresh(mixesAtom)
  const shows = AsyncResult.getOrElse(useAtomValue(useShowsAtom()), () => [])
  const colors = useThemeColors()
  const [tag, setTag] = useState<string | null>(null)
  const pull = usePullToRefresh(AsyncResult.isWaiting(result), refresh)
  const mixes = AsyncResult.isSuccess(result) ? result.value : null
  const tags = useMemo(() => mixTags(mixes ?? []), [mixes])
  const sections = useMemo(() => groupByYear(withTag(mixes ?? [], tag)), [mixes, tag])

  return (
    <>
      <Stack.Screen options={{ title: 'Mixes' }} />
      <TagFilter tags={tags} selected={tag} onSelect={setTag} />
      <SectionList
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior='automatic'
        contentContainerStyle={{
          paddingHorizontal: spacing.page,
          paddingBottom: spacing.section,
        }}
        stickySectionHeadersEnabled={false}
        sections={sections}
        keyExtractor={(mix) => mix.id}
        renderItem={({ item }) => <MixLinkRow mix={item} shows={shows} />}
        renderSectionHeader={({ section }) => (
          <AppText variant='section' style={{ paddingTop: 20, paddingBottom: 4 }}>
            {section.title}
          </AppText>
        )}
        ListHeaderComponent={
          <View style={{ gap: 12, alignItems: 'flex-start' }}>
            <View style={{ alignSelf: 'stretch' }}>
              <OfflineBanner onRetry={refresh} />
            </View>
            {tag ? <Chip label={`${tag}, show all`} selected onPress={() => setTag(null)} /> : null}
          </View>
        }
        ListEmptyComponent={
          <ResultView result={result} onRetry={refresh}>
            {() =>
              tag ? (
                <EmptyState title='No mixes with this tag' />
              ) : (
                <EmptyState
                  title='No mixes yet'
                  detail='New mixes appear here when they are out.'
                />
              )
            }
          </ResultView>
        }
        refreshControl={<RefreshControl {...pull} tintColor={colors.dim} />}
      />
    </>
  )
}
