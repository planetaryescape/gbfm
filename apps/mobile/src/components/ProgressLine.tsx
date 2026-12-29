import { View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

export function ProgressLine({
  progress,
  color,
  label,
}: {
  readonly progress: number
  readonly color?: string
  readonly label: string
}) {
  const colors = useThemeColors()

  const percent = Number.isFinite(progress)
    ? Math.round(Math.min(Math.max(progress, 0), 1) * 100)
    : 0

  return (
    <View
      accessible
      accessibilityRole='progressbar'
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={{
        height: 3,
        borderRadius: radii.round,
        overflow: 'hidden',
        backgroundColor: colors.line,
      }}>
      <View
        style={{ width: `${percent}%`, height: '100%', backgroundColor: color ?? colors.ink }}
      />
    </View>
  )
}
