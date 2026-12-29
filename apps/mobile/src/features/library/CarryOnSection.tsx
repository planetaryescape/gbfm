import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback } from 'react'
import { Pressable, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { ProgressLine } from '@/components/ProgressLine'
import { minutesLabel } from '@/music/duration'
import { mixSummary } from '@/music/mixSummary'
import { colourPair } from '@/music/palette'
import { routes } from '@/navigation/routes'
import type { Mix } from '@/store/atoms/mixes'
import { useIsDark, useThemeColors } from '@/theme/colors'

import type { CarryOnEntry } from './carryOn'
import { carryOnAtom } from './carryOnAtom'

function CarryOnRow({ mix, position }: CarryOnEntry<Mix>) {
  const router = useRouter()
  const colors = useThemeColors()
  const isDark = useIsDark()

  const { track, isPlaying, currentTime, duration, loadAndPlay, togglePlayback } = useNowPlaying()

  const { number, title } = mixSummary(mix)
  const isCurrent = track?.id === mix.id
  const length = isCurrent ? duration : 0

  const status =
    length > 0
      ? `${minutesLabel(Math.max(length - currentTime, 0))} left`
      : `${minutesLabel(position)} in`

  const { pale, deep } = colourPair(mix.slug, number)

  const listen = () => {
    if (!isCurrent) loadAndPlay(mix)
    else if (!isPlaying) togglePlayback()
    router.push(routes.player)
  }

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`Carry on listening to ${title}, ${status}`}
      onPress={listen}
      style={({ pressed }) => ({
        minHeight: 54,
        justifyContent: 'center',
        gap: 10,
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
        opacity: pressed ? 0.6 : 1,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
        <AppText variant='headline' numberOfLines={1} style={{ flex: 1 }}>
          {title}
        </AppText>
        <AppText variant='supporting' tone='dim'>
          {status}
        </AppText>
      </View>
      {length > 0 ? (
        <ProgressLine
          progress={currentTime / length}
          color={isDark ? pale : deep}
          label={`Progress through ${title}`}
        />
      ) : null}
    </Pressable>
  )
}

export function CarryOnSection() {
  const result = useAtomValue(carryOnAtom)
  const refresh = useAtomRefresh(carryOnAtom)

  useFocusEffect(useCallback(() => refresh(), [refresh]))

  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null

  return (
    <View>
      <AppText variant='section' style={{ paddingTop: 8 }}>
        Carry on
      </AppText>
      {result.value.map((entry) => (
        <CarryOnRow key={entry.mix.id} {...entry} />
      ))}
    </View>
  )
}
