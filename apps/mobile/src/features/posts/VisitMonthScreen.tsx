import { useAtomSet } from '@effect/atom-react'
import type { MicroPostTimelineMonth } from '@gbfm/api/navigation'
import { Data, Effect, Exit } from 'effect'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native'

import { loadReaderNavigation, loadReaderPost } from '@/api/tweetReader'
import { AppText } from '@/components/AppText'
import { LoadingBlock } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { TweetsStatus } from '@/components/Tweets/TweetsStatus'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useAuthIdentity, useAuthStore } from '@/store/auth'
import { useThemeColors } from '@/theme/colors'
import { radii, spacing } from '@/theme/shape'
import { monthGrid } from '@/tweets/monthGrid'
import { saveReaderPosition } from '@/tweets/readerPosition'
import { checkpoints, readerConnection } from '@/tweets/useTweetReader'

import { SheetHeader } from './SheetHeader'

type Timeline = ReadonlyArray<MicroPostTimelineMonth>

type MonthsState =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Failed' }
  | { readonly _tag: 'Ready'; readonly timeline: Timeline }

const MonthsState = Data.taggedEnum<MonthsState>()

const initialState = MonthsState.Loading()

const loadTimeline = (sessionToken: string | null, slug: string | null) =>
  Effect.gen(function* () {
    const connection = yield* readerConnection(sessionToken)
    const from = slug ?? (yield* loadReaderPost(connection, null))?.post.slug

    if (!from) return []

    return (yield* loadReaderNavigation(connection, from)).timeline
  }).pipe(Effect.timeout('15 seconds'))

const LARGE_TEXT = 1.3

function MonthButton({
  name,
  year,
  selected,
  slug,
  basis,
  onVisit,
}: {
  readonly name: string
  readonly year: string
  readonly selected: boolean
  readonly slug: string | null
  readonly basis: '22%' | '47%'
  readonly onVisit: (slug: string) => void
}) {
  const colors = useThemeColors()

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={slug ? `Visit ${name} ${year}` : `${name} ${year}, no tweets`}
      accessibilityState={{ disabled: !slug, selected }}
      disabled={!slug}
      onPress={() => {
        if (slug) onVisit(slug)
      }}
      style={({ pressed }) => ({
        flexBasis: basis,
        flexGrow: 1,
        minHeight: 48,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 12,
        backgroundColor: selected ? colors.ink : slug ? colors.fill : 'transparent',
        opacity: pressed ? 0.6 : 1,
      })}>
      <AppText variant='label' tone={selected ? 'background' : slug ? 'ink' : 'dim'}>
        {name.slice(0, 3)}
      </AppText>
    </Pressable>
  )
}

function Months({
  timeline,
  selected,
  onVisit,
}: {
  readonly timeline: Timeline
  readonly selected: string | undefined
  readonly onVisit: (slug: string) => void
}) {
  const { fontScale } = useWindowDimensions()
  const basis = fontScale > LARGE_TEXT ? '47%' : '22%'

  if (timeline.length === 0) return <EmptyState title='No tweets yet' />

  return (
    <View style={{ gap: 24 }}>
      {monthGrid(timeline).map(({ year, months }) => (
        <View key={year} style={{ gap: 10 }}>
          <AppText variant='section'>{year}</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {months.map(({ month, name, slug }) => (
              <MonthButton
                key={month}
                name={name}
                year={year}
                slug={slug}
                selected={month === selected}
                basis={basis}
                onVisit={onVisit}
              />
            ))}
          </View>
        </View>
      ))}
    </View>
  )
}

function LoadingMonths() {
  return (
    <View
      accessible
      accessibilityRole='progressbar'
      accessibilityLabel='Loading'
      style={{ gap: 8 }}>
      <LoadingBlock width={64} height={22} />
      {['first', 'second', 'third'].map((row) => (
        <LoadingBlock key={row} height={48} radius={radii.surface} />
      ))}
    </View>
  )
}

export function VisitMonthScreen() {
  const [attempt, setAttempt] = useState(0)

  return <VisitMonth key={attempt} onRetry={() => setAttempt((value) => value + 1)} />
}

function VisitMonth({ onRetry }: { readonly onRetry: () => void }) {
  const { from, month } = useLocalSearchParams<{ from?: string; month?: string }>()
  const router = useRouter()
  const identity = useAuthIdentity()
  const sessionToken = useAuthStore((auth) => auth.sessionToken)
  const remember = useAtomSet(checkpoints)
  const [state, setState] = useState<MonthsState>(initialState)
  const slug = from ?? null

  useEffect(() => {
    const controller = new AbortController()

    if (identity !== null)
      void Effect.runPromiseExit(loadTimeline(sessionToken, slug), {
        signal: controller.signal,
      }).then((exit) => {
        if (controller.signal.aborted) return
        setState(
          Exit.isSuccess(exit) ? MonthsState.Ready({ timeline: exit.value }) : MonthsState.Failed(),
        )
      })

    return () => controller.abort()
  }, [identity, sessionToken, slug])

  const visit = (target: string) => {
    if (identity === null) return
    void haptics.select()
    saveReaderPosition(identity, target)
    remember((positions) => ({ ...positions, [identity]: target }))
    router.dismissTo(routes.tweets)
  }

  return (
    <View style={{ flex: 1 }}>
      <SheetHeader title='Visit a month' />
      <View style={{ paddingHorizontal: spacing.page }}>
        <OfflineBanner detail='Months need a connection.' onRetry={onRetry} />
      </View>
      {MonthsState.$is('Failed')(state) ? (
        <TweetsStatus kind='error' message="Months didn't load" onRetry={onRetry} />
      ) : (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: spacing.page,
            paddingBottom: spacing.section,
          }}>
          {MonthsState.$is('Ready')(state) ? (
            <Months timeline={state.timeline} selected={month} onVisit={visit} />
          ) : (
            <LoadingMonths />
          )}
        </ScrollView>
      )}
    </View>
  )
}
