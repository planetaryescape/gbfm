import { Pressable } from 'react-native'

import { AppText } from '@/components/AppText'
import { controlHeight } from '@/theme/shape'

export function TextLink({
  label,
  onPress,
  accessibilityLabel,
}: {
  readonly label: string
  readonly onPress: () => void
  readonly accessibilityLabel?: string
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: controlHeight,
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}>
      <AppText variant='label' tone='tint'>
        {label}
      </AppText>
    </Pressable>
  )
}
