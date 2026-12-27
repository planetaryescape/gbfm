import { Pressable, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'
import { tagLabel } from '@/tweets/tagText'

export function ComposerTagSuggestions({
  suggestions,
  onPick,
}: {
  readonly suggestions: ReadonlyArray<string>
  readonly onPick: (tag: string) => void
}) {
  const colors = useThemeColors()

  if (suggestions.length === 0) return null

  return (
    <View
      accessibilityRole='menu'
      style={{
        borderRadius: radii.surface,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.raised,
        overflow: 'hidden',
      }}>
      {suggestions.map((tag, index) => (
        <Pressable
          key={tag}
          accessibilityRole='menuitem'
          onPress={() => onPick(tag)}
          style={({ pressed }) => ({
            minHeight: 44,
            justifyContent: 'center',
            paddingHorizontal: 14,
            borderTopWidth: index === 0 ? 0 : 1,
            borderTopColor: colors.line,
            backgroundColor: pressed ? colors.fill : 'transparent',
          })}>
          <AppText variant='supporting'>#{tagLabel(tag)}</AppText>
        </Pressable>
      ))}
    </View>
  )
}
