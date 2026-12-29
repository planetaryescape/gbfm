import { useSegments } from 'expo-router'
import { Animated, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { Symbol } from '@/components/Symbol'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

import { useAnimatedToast } from './useAnimatedToast'

export function QueueToast() {
  const { queueNotice } = useNowPlaying()
  const colors = useThemeColors()
  const insets = useSafeAreaInsets()
  const { progress, message } = useAnimatedToast(queueNotice)
  const segments = useSegments()

  if (!message || segments.at(-1) === 'now-playing' || segments.at(-1) === 'queue') return null

  return (
    <Animated.View
      pointerEvents='none'
      accessibilityLiveRegion='polite'
      style={{
        position: 'absolute',
        left: 24,
        right: 24,
        bottom: insets.bottom + 120,
        alignItems: 'center',
        opacity: progress,
        transform: [
          { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
        ],
      }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
          maxWidth: '100%',
          borderRadius: radii.surface,
          borderWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.raised,
          paddingHorizontal: 14,
          paddingVertical: 10,
        }}>
        <Symbol name='check' size={14} color={colors.ink} />
        <AppText variant='supporting' numberOfLines={1} style={{ flexShrink: 1 }}>
          {message}
        </AppText>
      </View>
    </Animated.View>
  )
}
