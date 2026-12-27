import { isLiquidGlassAvailable } from 'expo-glass-effect'
import { Stack, useIsFocused } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ShowLettering, type ShowIdentity } from '@/components/ShowCard'
import { colourPair } from '@/music/palette'
import { useIsDark, useThemeColors } from '@/theme/colors'
import { controlHeight } from '@/theme/shape'

const floatingHeader = isLiquidGlassAvailable()

export function ShowHeaderBar({
  slug,
  overHeader,
}: {
  readonly slug: string
  readonly overHeader: boolean
}) {
  const colors = useThemeColors()
  const isDark = useIsDark()
  const isFocused = useIsFocused()
  const { deep, pale } = colourPair(slug)
  const onColour = overHeader || !floatingHeader

  return (
    <>
      <Stack.Screen
        options={{
          headerTintColor: onColour ? pale : colors.ink,
          headerStyle: { backgroundColor: floatingHeader ? 'transparent' : deep },
        }}
      />
      {isFocused ? <StatusBar style={onColour || isDark ? 'light' : 'dark'} /> : null}
    </>
  )
}

export function ShowHeader({
  show,
  onHeight,
}: {
  readonly show: ShowIdentity
  readonly onHeight: (height: number) => void
}) {
  const insets = useSafeAreaInsets()

  return (
    <View
      accessible
      accessibilityRole='header'
      accessibilityLabel={show.draft ? `${show.title}, unpublished draft` : show.title}
      onLayout={({ nativeEvent }) => onHeight(nativeEvent.layout.height)}
      style={{
        paddingTop: floatingHeader ? insets.top + controlHeight + 12 : 12,
        paddingBottom: 28,
        paddingHorizontal: 20,
        backgroundColor: colourPair(show.slug).deep,
      }}>
      <ShowLettering show={show} lines={/\s/.test(show.title.trim()) ? 2 : 1} fontSize={76} />
    </View>
  )
}
