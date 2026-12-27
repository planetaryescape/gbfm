import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect'
import { View, type ViewProps } from 'react-native'

import { useIsDark, useThemeColors } from '@/theme/colors'

const glassAvailable = isLiquidGlassAvailable() && isGlassEffectAPIAvailable()

export function GlassSurface({ style, ...props }: ViewProps) {
  const colors = useThemeColors()
  const isDark = useIsDark()

  if (glassAvailable)
    return (
      <GlassView {...props} isInteractive colorScheme={isDark ? 'dark' : 'light'} style={style} />
    )

  return (
    <View
      {...props}
      style={[
        {
          backgroundColor: colors.raised,
          borderColor: colors.line,
          borderWidth: 1,
          shadowColor: colors.shadow,
          shadowOpacity: 0.08,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 2,
        },
        style,
      ]}
    />
  )
}
