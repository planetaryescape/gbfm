import type { ReactNode } from 'react'
import { Pressable, View, type ViewStyle } from 'react-native'

import { useThemeColors } from '@/theme/colors'

import { AppText } from './AppText'
import { Symbol } from './Symbol'

type ListRowProps = {
  readonly title: string
  readonly detail?: string | null | undefined
  readonly leading?: ReactNode
  readonly trailing?: ReactNode
  readonly onPress?: () => void
  readonly accessibilityLabel?: string
}

export function RowChevron() {
  const colors = useThemeColors()

  return <Symbol name='chevron' size={14} color={colors.dim} />
}

export function ListRow({
  title,
  detail,
  leading,
  trailing,
  onPress,
  accessibilityLabel,
}: ListRowProps) {
  const colors = useThemeColors()

  const style: ViewStyle = {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
  }

  const content = (
    <>
      {leading}
      <View style={{ flex: 1, gap: 1 }}>
        <AppText variant='headline' numberOfLines={2}>
          {title}
        </AppText>
        {detail ? (
          <AppText variant='supporting' tone='dim' numberOfLines={2}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {trailing === undefined && onPress ? <RowChevron /> : trailing}
    </>
  )

  return onPress ? (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={accessibilityLabel ?? [title, detail].filter(Boolean).join(', ')}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: pressed ? 0.6 : 1 }]}>
      {content}
    </Pressable>
  ) : (
    <View accessible accessibilityLabel={accessibilityLabel} style={style}>
      {content}
    </View>
  )
}
