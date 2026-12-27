import type { PropsWithChildren } from 'react'
import { ScrollView } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

export function FormScreen({ children }: PropsWithChildren) {
  const colors = useThemeColors()

  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior='automatic'
      keyboardDismissMode='interactive'
      keyboardShouldPersistTaps='handled'
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{
        padding: spacing.page,
        paddingBottom: spacing.section,
        gap: 12,
      }}>
      {children}
    </ScrollView>
  )
}
