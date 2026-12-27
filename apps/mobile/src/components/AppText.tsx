import { Text, type TextProps } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { textStyles, type TextVariant } from '@/theme/type'

type AppTextProps = TextProps & {
  readonly variant?: TextVariant
  readonly tone?: 'ink' | 'dim' | 'tint' | 'error' | 'background'
}

const headers: ReadonlySet<TextVariant> = new Set(['largeTitle', 'title', 'section'])

export function AppText({ variant = 'body', tone = 'ink', style, ...props }: AppTextProps) {
  const colors = useThemeColors()

  return (
    <Text
      accessibilityRole={headers.has(variant) ? 'header' : undefined}
      {...props}
      style={[textStyles[variant], { color: colors[tone] }, style]}
    />
  )
}
