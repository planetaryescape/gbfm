import type { PropsWithChildren } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'

import { useThemeColors, withAlpha } from '@/theme/colors'
import { radii } from '@/theme/shape'

type Props = PropsWithChildren<{
  readonly highlighted?: boolean
  readonly style?: StyleProp<ViewStyle>
}>

export function Panel({ highlighted = false, style, children }: Props) {
  const colors = useThemeColors()

  return (
    <View
      style={[
        {
          borderWidth: 1,
          borderRadius: radii.surface,
          borderColor: highlighted ? colors.accentSurface : withAlpha(colors.muted, 0.3),
          backgroundColor: highlighted ? withAlpha(colors.accentSurface, 0.1) : colors.surface,
        },
        style,
      ]}>
      {children}
    </View>
  )
}
