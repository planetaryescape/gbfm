import { Children, type PropsWithChildren } from 'react'
import { Pressable, Switch, useWindowDimensions, View, type ViewStyle } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

import { AppText } from './AppText'
import { RowChevron } from './ListRow'

export function SettingsSection({
  title,
  children,
}: PropsWithChildren<{ readonly title?: string }>) {
  const colors = useThemeColors()

  return (
    <View style={{ gap: 8 }}>
      {title ? (
        <AppText variant='label' tone='dim' accessibilityRole='header'>
          {title}
        </AppText>
      ) : null}
      <View
        style={{
          backgroundColor: colors.fill,
          borderRadius: radii.surface,
          paddingHorizontal: 14,
          overflow: 'hidden',
        }}>
        {Children.map(Children.toArray(children), (child, index) => (
          <View style={{ borderTopWidth: index === 0 ? 0 : 1, borderTopColor: colors.line }}>
            {child}
          </View>
        ))}
      </View>
    </View>
  )
}

const rowStyle: ViewStyle = {
  minHeight: 48,
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  paddingVertical: 11,
}

export function SettingsRow({
  title,
  detail,
  value,
  onPress,
  destructive = false,
}: {
  readonly title: string
  readonly detail?: string
  readonly value?: string
  readonly onPress?: () => void
  readonly destructive?: boolean
}) {
  const { fontScale } = useWindowDimensions()
  const stackValue = fontScale >= 1.5

  const valueText = value ? (
    <AppText tone='dim' style={{ flexShrink: 1, textAlign: stackValue ? 'left' : 'right' }}>
      {value}
    </AppText>
  ) : null

  const content = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText tone={destructive ? 'error' : 'ink'}>{title}</AppText>
        {detail ? (
          <AppText variant='supporting' tone='dim'>
            {detail}
          </AppText>
        ) : null}
        {stackValue ? valueText : null}
      </View>
      {stackValue ? null : valueText}
      {onPress && !destructive ? <RowChevron /> : null}
    </>
  )

  return onPress ? (
    <Pressable
      accessibilityRole='button'
      onPress={onPress}
      style={({ pressed }) => [rowStyle, { opacity: pressed ? 0.6 : 1 }]}>
      {content}
    </Pressable>
  ) : (
    <View style={rowStyle}>{content}</View>
  )
}

export function SettingsToggle({
  title,
  value,
  onChange,
  disabled = false,
}: {
  readonly title: string
  readonly value: boolean
  readonly onChange: (value: boolean) => void
  readonly disabled?: boolean
}) {
  const colors = useThemeColors()

  return (
    <View style={rowStyle}>
      <AppText style={{ flex: 1 }} accessible={false}>
        {title}
      </AppText>
      <Switch
        accessibilityLabel={title}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.success }}
      />
    </View>
  )
}
