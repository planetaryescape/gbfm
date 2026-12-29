import { TextInput, type TextInputProps, View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'
import { textStyles } from '@/theme/type'

import { Symbol } from './Symbol'

export function SearchField({
  label,
  ...input
}: Omit<TextInputProps, 'style'> & { readonly label: string }) {
  const colors = useThemeColors()

  return (
    <View
      style={{
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingHorizontal: 16,
        borderRadius: radii.round,
        backgroundColor: colors.fill,
      }}>
      <Symbol name='search' size={18} color={colors.dim} />
      <TextInput
        placeholder={label}
        {...input}
        accessibilityLabel={label}
        accessibilityRole='search'
        autoCapitalize='none'
        autoCorrect={false}
        clearButtonMode='while-editing'
        returnKeyType='search'
        placeholderTextColor={colors.dim}
        selectionColor={colors.tint}
        style={{ ...textStyles.body, flex: 1, minHeight: 48, padding: 0, color: colors.ink }}
      />
    </View>
  )
}
