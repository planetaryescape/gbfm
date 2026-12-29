import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import type { AudioResponse } from '@gbfm/api/audio'
import { AsyncResult } from 'effect/reactivity'
import { useMemo } from 'react'
import { View } from 'react-native'

import { getVisibleMixDetail, type MixDetail } from '@/api/mixDetail'
import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ResultView } from '@/components/ResultView'
import { ScrollScreen } from '@/components/ScrollScreen'
import { mixSummary } from '@/music/mixSummary'
import { tracklistOf } from '@/music/tracklist'
import { mixDetailFamily } from '@/store/atoms/mix-detail'
import { mixesAtom } from '@/store/atoms/mixes'
import { useShowsAtom } from '@/store/atoms/shows'
import { useSession } from '@/store/useSession'
import { spacing } from '@/theme/shape'

import { ListenButton } from './ListenButton'
import { MixByline } from './MixByline'
import { MixMenu } from './MixMenu'
import { RetryRow } from './RetryRow'
import { showOf } from './showOf'
import { TimedTracklist } from './TimedTracklist'
import { useSessionAtom } from './useSessionAtom'
import { WriteUp } from './WriteUp'

type PageMix = typeof AudioResponse.Type & Partial<Pick<MixDetail, 'show' | 'richContent'>>

function MixBody({ mix }: { readonly mix: PageMix }) {
  const entries = useMemo(() => tracklistOf(mix), [mix])

  return (
    <View style={{ gap: 12 }}>
      <View style={{ paddingHorizontal: spacing.page }}>
        <WriteUp
          document={mix.richContent}
          description={mix.description}
          policy={mix.draft ? 'private-preview' : 'public'}
        />
      </View>
      <View>
        <TimedTracklist mix={mix} entries={entries} />
      </View>
    </View>
  )
}

function MixPage({
  mix,
  settled,
  failed,
  onRetry,
}: {
  readonly mix: PageMix
  readonly settled: boolean
  readonly failed: boolean
  readonly onRetry: () => void
}) {
  const shows = AsyncResult.getOrElse(useAtomValue(useShowsAtom()), () => [])
  const listedShow = showOf(mix, shows)
  const { title } = mixSummary(mix)

  return (
    <>
      <MixMenu mix={mix} show={listedShow ?? mix.show} />
      <ScrollScreen bleed>
        <Artwork
          slug={mix.slug}
          thumbnailUrl={mix.thumbnailUrl}
          showThumbnailUrl={listedShow?.thumbnailUrl}
          draft={mix.draft}
          radius={0}
          accessibilityLabel={`Artwork for ${title}`}
        />
        <View style={{ padding: spacing.page, gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ flex: 1 }}>
              <AppText variant='title'>{title}</AppText>
              <MixByline mix={mix} />
            </View>
            <ListenButton mix={mix} />
          </View>
          <OfflineBanner onRetry={onRetry} />
          {failed ? <RetryRow title='Could not load mix details' onRetry={onRetry} /> : null}
        </View>
        {settled ? (
          <MixBody mix={mix} />
        ) : (
          <View style={{ paddingHorizontal: spacing.page }}>
            <LoadingRows />
          </View>
        )}
      </ScrollScreen>
    </>
  )
}

export function MixScreen({ slug }: { readonly slug: string }) {
  const atom = useSessionAtom(slug, useSession(), mixDetailFamily, getVisibleMixDetail)
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)

  const listed = AsyncResult.getOrElse(useAtomValue(mixesAtom), () => []).find(
    (mix) => mix.slug === slug,
  )

  const mix = AsyncResult.isSuccess(result) ? result.value : listed

  if (mix)
    return (
      <MixPage
        key={mix.id}
        mix={mix}
        settled={!AsyncResult.isInitial(result)}
        failed={AsyncResult.isFailure(result)}
        onRetry={refresh}
      />
    )

  return (
    <ScrollScreen>
      <OfflineBanner onRetry={refresh} />
      <ResultView result={result} onRetry={refresh}>
        {() => <EmptyState title='Mix not found' detail='It may have been moved or unpublished.' />}
      </ResultView>
    </ScrollScreen>
  )
}
