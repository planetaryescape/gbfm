import { Stack } from 'expo-router'

import { sheetOptions, useFloatingHeaderOptions, useStackScreenOptions } from '@/theme/navigation'

export const unstable_settings = { initialRouteName: 'index' }

export default function TweetsStackLayout() {
  const screenOptions = useStackScreenOptions()
  const floatingHeader = useFloatingHeaderOptions()

  return (
    <Stack screenOptions={{ ...screenOptions, ...floatingHeader }}>
      <Stack.Screen name='index' options={{ headerShown: false }} />
      <Stack.Screen name='archive' options={{ title: 'Tweet archive', headerTransparent: false }} />
      <Stack.Screen name='tweet/[slug]' options={{ title: 'Tweet', headerTransparent: false }} />
      <Stack.Screen name='replies/[slug]' options={sheetOptions} />
      <Stack.Screen name='month' options={sheetOptions} />
    </Stack>
  )
}
