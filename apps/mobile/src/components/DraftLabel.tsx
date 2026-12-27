import { Text } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

export function DraftLabel() {
  const colors = useThemeColors()

  return (
    <Text
      accessibilityLabel='Unpublished draft'
      style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 11 }}>
      Draft
    </Text>
  )
}
