import { Pressable } from 'react-native'

import { AppText } from '@/components/AppText'
import { controlHeight } from '@/theme/shape'

export function TextLink({
  label,
  onPress,
}: {
  readonly label: string
  readonly onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole='button'
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: controlHeight,
        alignSelf: 'flex-start',
        justifyContent: 'center',
        opacity: pressed ? 0.6 : 1,
      })}>
      <AppText variant='label' tone='tint'>
        {label}
      </AppText>
    </Pressable>
  )
}
