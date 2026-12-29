import type { RichContentBlock } from '@gbfm/rich-content/schema'
import {
  spotlightSteps,
  spotlightStructure,
  stepAt,
  stepPosition,
} from '@gbfm/rich-content/spotlight'
import { useFocusEffect } from 'expo-router'
import { useMemo, useState } from 'react'
import { AccessibilityInfo, View } from 'react-native'

import { EmptyState, ErrorState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { TweetsStatus } from '@/components/Tweets/TweetsStatus'
import { TweetSwipeSurface } from '@/components/Tweets/TweetSwipeSurface'
import { pageLabel } from '@/editorial/page'
import { stepTo } from '@/editorial/progressState'
import { readSpotlightProgress, saveSpotlightProgress } from '@/editorial/spotlightProgress'
import { useEditorial } from '@/editorial/useEditorial'
import { useStepAnnouncement } from '@/editorial/useStepAnnouncement'
import { haptics } from '@/feedback/haptics'
import { useOptionalJourneys } from '@/observability/context'
import { spacing } from '@/theme/shape'

import { SpotlightOnboarding } from './SpotlightOnboarding'
import { EditorialPageView, SpotlightStep } from './SpotlightStep'

const announceStep = (label: string) => AccessibilityInfo.announceForAccessibility(label)

function Walk({
  slug,
  title,
  cover,
  blocks,
}: {
  readonly slug: string
  readonly title: string
  readonly cover: string | null
  readonly blocks: ReadonlyArray<RichContentBlock>
}) {
  const structure = useMemo(() => spotlightStructure(blocks), [blocks])
  const steps = useMemo(() => spotlightSteps(structure), [structure])
  const [progress, setProgress] = useState(() => readSpotlightProgress(slug))
  const [entering, setEntering] = useState<'older' | 'newer' | null>(null)
  const current = stepAt(steps, progress.at)
  const step = steps[current]
  const label = pageLabel({ title, steps, chapters: structure.chapters, index: current })
  useFocusEffect(useStepAnnouncement(label.announcement, announceStep))

  const go = (index: number) => {
    const target = steps[index]

    if (!target) return
    void haptics.select()
    setEntering(index > current ? 'older' : 'newer')
    const updated = stepTo(stepPosition(target))
    setProgress(updated)
    saveSpotlightProgress(slug, updated)
  }

  const menu = [
    { title: 'Previous page', disabled: current === 0, onPress: () => go(current - 1) },
    { title: 'Next page', disabled: current === steps.length - 1, onPress: () => go(current + 1) },
    { title: 'Back to introduction', disabled: current === 0, onPress: () => go(0) },
  ]

  return (
    <TweetSwipeSurface
      key={current}
      disabled={false}
      pending={false}
      newer={current > 0}
      older={current < steps.length - 1}
      entering={entering}
      onSwipe={(direction) => go(current + (direction === 'older' ? 1 : -1))}>
      {step ? (
        <SpotlightStep
          step={step}
          title={title}
          cover={cover}
          position={label.position}
          menu={menu}
          onStart={() => go(current === steps.length - 1 ? 0 : 1)}
          onboarding={<SpotlightOnboarding />}
        />
      ) : null}
    </TweetSwipeSurface>
  )
}

function Reader({ slug, retry }: { readonly slug: string; readonly retry: () => void }) {
  const journeys = useOptionalJourneys()
  const state = useEditorial(slug, undefined, journeys)

  if (state.status === 'loading') return <TweetsStatus kind='loading' />

  if (state.status === 'missing' || state.status === 'unavailable')
    return (
      <View style={{ padding: spacing.page }}>
        {state.status === 'missing' ? (
          <EmptyState title='This editorial is not available' />
        ) : (
          <ErrorState title="This editorial didn't load" onRetry={retry} />
        )}
      </View>
    )

  const document = state.post.richContent
  const blocks = document?.blocks ?? []

  return (
    <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: spacing.page }}>
        <OfflineBanner
          detail='Showing saved editorial. Music needs a connection.'
          onRetry={retry}
        />
      </View>
      {document?.layout === 'spotlight' ? (
        <Walk
          slug={slug}
          title={state.post.title}
          cover={state.post.thumbnailUrl}
          blocks={blocks}
        />
      ) : (
        <EditorialPageView
          title={state.post.title}
          cover={state.post.thumbnailUrl}
          blocks={blocks}
          position={null}
          menu={[]}
        />
      )}
    </View>
  )
}

export function SpotlightReader({ slug }: { readonly slug: string }) {
  const [attempt, setAttempt] = useState(0)

  return (
    <Reader key={`${slug}:${attempt}`} slug={slug} retry={() => setAttempt((value) => value + 1)} />
  )
}
