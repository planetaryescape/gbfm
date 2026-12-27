import { Pressable, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Symbol } from '@/components/Symbol'
import { useThemeColors } from '@/theme/colors'

export function ChoiceRow({
  title,
  detail,
  selected,
  onPress,
}: {
  readonly title: string
  readonly detail?: string
  readonly selected: boolean
  readonly onPress: () => void
}) {
  const colors = useThemeColors()

  return (
    <Pressable
      accessibilityRole='radio'
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 11,
        opacity: pressed ? 0.6 : 1,
      })}>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText>{title}</AppText>
        {detail ? (
          <AppText variant='supporting' tone='dim'>
            {detail}
          </AppText>
        ) : null}
      </View>
      {selected ? <Symbol name='check' size={16} color={colors.dim} /> : null}
    </Pressable>
  )
}
