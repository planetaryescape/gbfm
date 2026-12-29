import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useState } from 'react'
import { FlatList, View } from 'react-native'

import { getVisibleShowDetail, type ShowSummary } from '@/api/showDetail'
import type { ShowEpisode } from '@/api/shows'
import { AppText } from '@/components/AppText'
import { DraftLabel } from '@/components/DraftLabel'
import { LoadingBlock } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { SectionTitle } from '@/components/SectionTitle'
import type { ShowIdentity } from '@/components/ShowCard'
import { useEpisodesAtom } from '@/store/atoms/episodes'
import { showDetailFamily } from '@/store/atoms/show-detail'
import { useShowsAtom } from '@/store/atoms/shows'
import { useSession } from '@/store/useSession'
import { useThemeColors } from '@/theme/colors'
import { controlHeight, spacing } from '@/theme/shape'

import { EpisodeRow } from './EpisodeRow'
import { RetryRow } from './RetryRow'
import { ShowHeader, ShowHeaderBar } from './ShowHeader'
import { ShowMenu } from './ShowMenu'
import { useSessionAtom } from './useSessionAtom'
import { WriteUp } from './WriteUp'

function AboutShow({ show, settled }: { readonly show: ShowSummary; readonly settled: boolean }) {
  const hosts = (show.hosts ?? []).map((host) => host.name).join(', ')

  return (
    <View style={{ gap: 6 }}>
      {show.draft ? <DraftLabel /> : null}
      {hosts ? <AppText variant='headline'>{`Hosted by ${hosts}`}</AppText> : null}
      {settled ? (
        <WriteUp
          document={show.richContent}
          description={show.description}
          policy={show.draft ? 'private-preview' : 'public'}
        />
      ) : (
        <LoadingBlock height={60} />
      )}
    </View>
  )
}

const episodeCount = (count: number) => (count === 1 ? '1 episode' : `${count} episodes`)

const noEpisodes: ReadonlyArray<ShowEpisode> = []

function ShowPage({
  identity,
  show,
  settled,
  failed,
  onRetry,
}: {
  readonly identity: ShowIdentity
  readonly show: ShowSummary | undefined
  readonly settled: boolean
  readonly failed: boolean
  readonly onRetry: () => void
}) {
  const colors = useThemeColors()
  const episodesAtom = useEpisodesAtom(identity.slug)
  const result = useAtomValue(episodesAtom)
  const refreshEpisodes = useAtomRefresh(episodesAtom)
  const [headerHeight, setHeaderHeight] = useState(0)
  const [overHeader, setOverHeader] = useState(true)
  const episodes = AsyncResult.isSuccess(result) ? result.value : null

  const retry = () => {
    onRetry()
    refreshEpisodes()
  }

  return (
    <>
      <ShowHeaderBar slug={identity.slug} overHeader={overHeader} />
      {show ? <ShowMenu show={show} episodes={episodes} /> : null}
      <FlatList
        style={{ flex: 1, backgroundColor: colors.background }}
        contentInsetAdjustmentBehavior='never'
        contentContainerStyle={{ paddingBottom: 160 }}
        scrollEventThrottle={32}
        onScroll={({ nativeEvent }) =>
          setOverHeader(nativeEvent.contentOffset.y < Math.max(1, headerHeight - controlHeight * 2))
        }
        data={episodes ?? noEpisodes}
        keyExtractor={(episode) => episode.id}
        renderItem={({ item }) => (
          <View style={{ paddingHorizontal: spacing.page }}>
            <EpisodeRow episode={item} showTitle={identity.title} />
          </View>
        )}
        ListHeaderComponent={
          <View>
            <ShowHeader show={identity} onHeight={setHeaderHeight} />
            <View style={{ paddingHorizontal: spacing.page, paddingTop: spacing.page, gap: 12 }}>
              <OfflineBanner onRetry={retry} />
              {failed ? <RetryRow title='Could not load show details' onRetry={onRetry} /> : null}
              {show ? <AboutShow show={show} settled={settled} /> : null}
            </View>
            {episodes?.length ? (
              <View style={{ paddingHorizontal: spacing.page }}>
                <SectionTitle>{episodeCount(episodes.length)}</SectionTitle>
              </View>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <View style={{ paddingHorizontal: spacing.page, paddingTop: spacing.page }}>
            <ResultView result={result} onRetry={refreshEpisodes}>
              {() => <EmptyState title='No episodes yet' detail='New episodes appear here.' />}
            </ResultView>
          </View>
        }
      />
    </>
  )
}

export function ShowScreen({
  slug,
  title,
  draft,
}: {
  readonly slug: string
  readonly title: string | undefined
  readonly draft: string | undefined
}) {
  const atom = useSessionAtom(slug, useSession(), showDetailFamily, getVisibleShowDetail)
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)

  const listed = AsyncResult.getOrElse(useAtomValue(useShowsAtom()), () => []).find(
    (show) => show.slug === slug,
  )

  const missing = AsyncResult.isSuccess(result) && result.value === null
  const show = (AsyncResult.isSuccess(result) ? result.value : null) ?? listed
  const publicTitle = draft === '1' ? undefined : title
  const identity = show ?? (publicTitle ? { slug, title: publicTitle, thumbnailUrl: null } : null)

  if (identity && !missing)
    return (
      <ShowPage
        key={slug}
        identity={identity}
        show={show}
        settled={!AsyncResult.isInitial(result)}
        failed={AsyncResult.isFailure(result)}
        onRetry={refresh}
      />
    )

  return (
    <ScrollScreen>
      <OfflineBanner onRetry={refresh} />
      <ResultView result={result} onRetry={refresh}>
        {() => (
          <EmptyState title='Show not found' detail='It may have been moved or unpublished.' />
        )}
      </ResultView>
    </ScrollScreen>
  )
}
