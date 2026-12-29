import type { PropsWithChildren } from 'react'
import { Pressable, View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

import { AppText } from './AppText'

export function Chip({
  label,
  onPress,
  selected = false,
}: {
  readonly label: string
  readonly onPress: () => void
  readonly selected?: boolean
}) {
  const colors = useThemeColors()

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ selected }}
      hitSlop={{ top: 4, bottom: 4 }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 36,
        justifyContent: 'center',
        paddingHorizontal: 14,
        paddingVertical: 6,
        borderRadius: radii.round,
        backgroundColor: selected ? colors.ink : colors.fill,
        opacity: pressed ? 0.6 : 1,
      })}>
      <AppText variant='label' tone={selected ? 'background' : 'ink'}>
        {label}
      </AppText>
    </Pressable>
  )
}

export function ChipGroup({ children }: PropsWithChildren) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>
}
