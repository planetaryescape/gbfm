import { isLiquidGlassAvailable } from 'expo-glass-effect'

import { useThemeColors } from './colors'

const glassHeader = isLiquidGlassAvailable()

export function useStackScreenOptions() {
  const colors = useThemeColors()

  return {
    headerStyle: { backgroundColor: colors.background },
    headerTintColor: colors.ink,
    headerTitleStyle: { color: colors.ink, fontWeight: '600' },
    headerShadowVisible: false,
    headerBackButtonDisplayMode: 'minimal',
    contentStyle: { backgroundColor: colors.background },
  } as const
}

export function useFloatingHeaderOptions() {
  return {
    title: '',
    headerShown: true,
    headerTransparent: glassHeader,
    ...(glassHeader ? { headerStyle: { backgroundColor: 'transparent' } } : null),
  } as const
}

export const sheetOptions = {
  headerShown: false,
  presentation: 'formSheet' as const,
  sheetAllowedDetents: [0.6, 1],
  sheetGrabberVisible: true,
  sheetExpandsWhenScrolledToEdge: true,
}
