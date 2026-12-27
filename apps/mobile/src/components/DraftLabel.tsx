import { Text } from 'react-native'

import { useThemeColors } from '@/theme/colors'

export function DraftLabel() {
  const colors = useThemeColors()

  return (
    <Text accessibilityLabel='Unpublished draft' style={{ color: colors.muted, fontSize: 11 }}>
      Draft
    </Text>
  )
}
