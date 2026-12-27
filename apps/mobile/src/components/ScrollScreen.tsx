import type { ReactNode } from 'react'
import { Platform, RefreshControl, ScrollView } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

type ScrollScreenProps = {
  readonly children: ReactNode
  readonly hasHeader?: boolean
  readonly bleed?: boolean
  readonly refreshing?: boolean
  readonly onRefresh?: () => void
}

export function ScrollScreen({
  children,
  hasHeader = true,
  bleed = false,
  refreshing = false,
  onRefresh,
}: ScrollScreenProps) {
  const colors = useThemeColors()
  const insets = useSafeAreaInsets()
  const statusBar = Platform.OS === 'ios' || hasHeader ? 0 : insets.top

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior={bleed ? 'never' : 'automatic'}
      keyboardShouldPersistTaps='handled'
      contentContainerStyle={{
        paddingTop: statusBar,
        paddingHorizontal: bleed ? 0 : spacing.page,
        paddingBottom: bleed ? 160 : spacing.section,
      }}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.dim} />
        ) : undefined
      }>
      {children}
    </ScrollView>
  )
}
