import { Pressable, View } from 'react-native'

import { useIsOffline } from '@/store/useIsOffline'
import { useThemeColors } from '@/theme/colors'
import { controlHeight, radii } from '@/theme/shape'

import { AppText } from './AppText'

export function OfflineBanner({
  detail = 'Mixes need a connection.',
  onRetry,
}: {
  readonly detail?: string
  readonly onRetry: () => void
}) {
  const colors = useThemeColors()
  const offline = useIsOffline()

  if (!offline) return null

  return (
    <View
      accessibilityRole='alert'
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        borderRadius: radii.surface,
        backgroundColor: colors.ink,
        paddingHorizontal: 16,
        paddingVertical: 8,
      }}>
      <View style={{ flex: 1 }}>
        <AppText variant='label' tone='background'>
          You're offline
        </AppText>
        <AppText variant='supporting' tone='background'>
          {detail}
        </AppText>
      </View>
      <Pressable
        accessibilityRole='button'
        onPress={onRetry}
        style={{ minHeight: controlHeight, justifyContent: 'center', paddingLeft: 8 }}>
        <AppText variant='label' tone='background'>
          Retry
        </AppText>
      </Pressable>
    </View>
  )
}
