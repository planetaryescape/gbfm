import { useColorScheme } from 'react-native'

import { useColorSchemePreference } from '@/store/preferences'

type ControlColors = {
  readonly primary: string
  readonly primaryForeground: string
  readonly card: string
  readonly foreground: string
  readonly border: string
  readonly muted: string
  readonly destructive: string
  readonly destructiveForeground: string
}

type Tokens = {
  readonly background: string
  readonly ink: string
  readonly dim: string
  readonly line: string
  readonly fill: string
  readonly tint: string
  readonly raised: string
  readonly error: string
  readonly success: string
  readonly warning: string
}

export type ThemeColors = Tokens & {
  readonly controls: ControlColors
  /** Older names, kept until every screen is redesigned. New code uses the tokens above. */
  readonly accent: string
  readonly muted: string
  readonly text: string
  readonly strong: string
  readonly surface: string
  readonly onAccent: string
  readonly accentSurface: string
  readonly shadow: string
}

export const lightTokens: Tokens = {
  background: '#f6f8f9',
  ink: '#13212c',
  dim: '#546471',
  line: 'rgba(19, 33, 44, 0.11)',
  fill: 'rgba(19, 33, 44, 0.06)',
  tint: '#0f62c9',
  raised: '#ffffff',
  error: '#b3202c',
  success: '#1c7f4d',
  warning: '#8a5a00',
}

export const darkTokens: Tokens = {
  background: '#0e1a22',
  ink: '#eef5f8',
  dim: '#9db0bc',
  line: 'rgba(255, 255, 255, 0.12)',
  fill: 'rgba(255, 255, 255, 0.09)',
  tint: '#7fd8f5',
  raised: '#1a2831',
  error: '#ff9c97',
  success: '#5fd39a',
  warning: '#f3c56b',
}

const withLegacyNames = (tokens: Tokens): ThemeColors => ({
  ...tokens,
  controls: {
    primary: tokens.ink,
    primaryForeground: tokens.background,
    card: tokens.fill,
    foreground: tokens.ink,
    border: 'transparent',
    muted: tokens.line,
    destructive: tokens.error,
    destructiveForeground: tokens.background,
  },
  accent: tokens.tint,
  muted: tokens.dim,
  text: tokens.ink,
  strong: tokens.ink,
  surface: tokens.raised,
  onAccent: tokens.background,
  accentSurface: tokens.tint,
  shadow: '#000000',
})

const lightColors = withLegacyNames(lightTokens)

const darkColors = withLegacyNames(darkTokens)

export const withAlpha = (color: string, alpha: number): string => {
  if (!/^#[0-9a-fA-F]{6}$/.test(color)) return color

  const channel = Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0')

  return `${color}${channel}`
}

export const useIsDark = (): boolean => {
  const systemColorScheme = useColorScheme()
  const preference = useColorSchemePreference()

  return (preference === 'system' ? systemColorScheme : preference) !== 'light'
}

export const useThemeColors = (): ThemeColors => (useIsDark() ? darkColors : lightColors)
