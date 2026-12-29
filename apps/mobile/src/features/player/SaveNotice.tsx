import { useEffect } from 'react'
import { AccessibilityInfo, View } from 'react-native'

import { AppText } from '@/components/AppText'
import type { FavoriteNotice } from '@/favorites/favoriteState'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

export function SaveNotice({ notice }: { readonly notice: FavoriteNotice | null }) {
  const colors = useThemeColors()
  const message = notice?.message.replace('Tap the heart', 'Use the player menu')

  useEffect(() => {
    if (message) AccessibilityInfo.announceForAccessibility(message)
  }, [message])

  if (!notice) return null

  return (
    <View
      pointerEvents='none'
      style={{
        borderRadius: radii.surface,
        backgroundColor: colors.ink,
        paddingHorizontal: 16,
        paddingVertical: 10,
      }}>
      <AppText variant='supporting' tone='background' maxFontSizeMultiplier={1.6}>
        {message}
      </AppText>
    </View>
  )
}
