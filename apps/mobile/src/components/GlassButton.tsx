import { Pressable, type StyleProp, type ViewStyle } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { controlHeight, radii } from '@/theme/shape'

import { AppText } from './AppText'
import { GlassSurface } from './GlassSurface'
import { Symbol, type SymbolName } from './Symbol'

const roundStyle: StyleProp<ViewStyle> = {
  width: controlHeight,
  height: controlHeight,
  borderRadius: radii.round,
  alignItems: 'center',
  justifyContent: 'center',
}

export function GlassRound({ symbol }: { readonly symbol: SymbolName }) {
  const colors = useThemeColors()

  return (
    <GlassSurface style={roundStyle}>
      <Symbol name={symbol} color={colors.ink} />
    </GlassSurface>
  )
}

export function GlassRoundButton({
  symbol,
  label,
  onPress,
  disabled = false,
}: {
  readonly symbol: SymbolName
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{ opacity: disabled ? 0.5 : 1 }}>
      <GlassRound symbol={symbol} />
    </Pressable>
  )
}

export function GlassPill({
  label,
  onPress,
  tone = 'ink',
  disabled = false,
  selected,
}: {
  readonly label: string
  readonly onPress: () => void
  readonly tone?: 'ink' | 'tint'
  readonly disabled?: boolean
  readonly selected?: boolean
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={{ opacity: disabled ? 0.5 : 1 }}>
      <GlassSurface
        style={{
          minHeight: controlHeight,
          borderRadius: radii.round,
          paddingHorizontal: 18,
          paddingVertical: 8,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        <AppText variant='label' tone={tone}>
          {label}
        </AppText>
      </GlassSurface>
    </Pressable>
  )
}
