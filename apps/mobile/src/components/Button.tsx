import { Pressable, Text } from 'react-native'

import { StationSpinner } from '@/components/StationSpinner'
import { Glyph } from '@/icons/Glyph'
import type { GlyphName } from '@/icons/glyphs'
import { useThemeColors } from '@/theme/colors'
import { controlHeight, radii } from '@/theme/shape'
import { textStyles } from '@/theme/type'

type ButtonProps = {
  readonly label: string
  readonly onPress: () => void
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'destructive'
  readonly disabled?: boolean
  readonly busy?: boolean
  readonly selected?: boolean
  readonly accessibilityLabel?: string
  readonly role?: 'button' | 'link'
} & (
  | { readonly iconOnly: true; readonly glyph: GlyphName }
  | { readonly iconOnly?: false; readonly glyph?: GlyphName }
)

export function Button({
  label,
  onPress,
  variant = 'secondary',
  disabled = false,
  busy = false,
  selected,
  accessibilityLabel,
  role = 'button',
  glyph,
  iconOnly = false,
}: ButtonProps) {
  const { controls } = useThemeColors()

  const { foreground, background } = {
    primary: { foreground: controls.primaryForeground, background: controls.primary },
    secondary: { foreground: controls.foreground, background: controls.card },
    quiet: { foreground: controls.foreground, background: 'transparent' },
    destructive: { foreground: controls.destructiveForeground, background: controls.destructive },
  }[variant]

  const blocked = disabled || busy

  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled: blocked, busy, selected }}
      disabled={blocked}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: controlHeight,
        minWidth: controlHeight,
        paddingHorizontal: iconOnly ? 0 : 18,
        paddingVertical: 10,
        borderRadius: radii.control,
        backgroundColor:
          pressed && (variant === 'secondary' || variant === 'quiet') ? controls.muted : background,
        opacity: blocked ? 0.5 : pressed ? 0.8 : 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
      })}>
      {busy ? (
        <StationSpinner size='small' color={foreground} />
      ) : glyph ? (
        <Glyph name={glyph} size={20} color={foreground} />
      ) : null}
      {!iconOnly ? (
        <Text style={[textStyles.label, { color: foreground, flexShrink: 1, textAlign: 'center' }]}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  )
}
