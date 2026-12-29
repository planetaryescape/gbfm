import type { ReactNode } from 'react'
import { View } from 'react-native'

import { controlHeight } from '@/theme/shape'

import { AppText } from './AppText'

export function LargeTitleHeader({
  title,
  trailing,
}: {
  readonly title: string
  readonly trailing?: ReactNode
}) {
  return (
    <View
      style={{
        minHeight: controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingVertical: 8,
      }}>
      <AppText variant='largeTitle' style={{ flex: 1 }}>
        {title}
      </AppText>
      {trailing}
    </View>
  )
}
