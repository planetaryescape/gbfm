import { RegistryProvider, useAtomMount } from '@effect/atom-react'
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'

import { NowPlayingProvider } from '@/audio/NowPlayingProvider'
import { QueueToast } from '@/components/NowPlaying/QueueToast'
import { ObservabilityProvider } from '@/observability/context'
import { instrumentRoot, mobileObservabilityLayer } from '@/observability/sentry'
import { SpotifyConnectionProvider } from '@/spotify/connection'
import { FontsLoadedBridge, splashHideAtom, useFontsReady } from '@/store/atoms/fonts'
import { AuthProvider } from '@/store/auth'
import { installNativeDiskCache } from '@/store/nativeDiskCache'
import { PreferencesProvider } from '@/store/preferences'
import { darkTokens, lightTokens, useIsDark } from '@/theme/colors'
import { sheetOptions, useStackScreenOptions } from '@/theme/navigation'

import * as globalStyles from '../global.css'

installNativeDiskCache()

export const unstable_settings = { anchor: '(tabs)' }

void SplashScreen.preventAutoHideAsync()

void globalStyles

const darkTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: darkTokens.background, primary: darkTokens.tint },
}

const lightTheme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, background: lightTokens.background, primary: lightTokens.tint },
}

function Layout() {
  return (
    <RegistryProvider>
      <ObservabilityProvider layer={mobileObservabilityLayer}>
        <PreferencesProvider>
          <AppLayout />
        </PreferencesProvider>
      </ObservabilityProvider>
    </RegistryProvider>
  )
}

export default instrumentRoot(Layout, {
  touchEventBoundaryProps: { extractTextFromChildren: false },
})

function AppLayout() {
  const isDark = useIsDark()
  const screenOptions = useStackScreenOptions()

  return (
    <FontsLoadedBridge>
      <SplashGate>
        <NowPlayingProvider>
          <AuthProvider>
            <SpotifyConnectionProvider>
              <ThemeProvider value={isDark ? darkTheme : lightTheme}>
                <StatusBar style={isDark ? 'light' : 'dark'} />
                <Stack screenOptions={screenOptions}>
                  <Stack.Screen name='(tabs)' options={{ headerShown: false }} />
                  <Stack.Screen
                    name='now-playing'
                    options={{
                      presentation: 'modal',
                      headerShown: false,
                      animation: 'slide_from_bottom',
                    }}
                  />
                  <Stack.Screen name='queue' options={sheetOptions} />
                  <Stack.Screen
                    name='compose'
                    options={{ title: '', presentation: 'modal', gestureEnabled: false }}
                  />
                  <Stack.Screen
                    name='expo-sharing'
                    options={{ title: 'Shared content', headerShown: false }}
                  />
                  <Stack.Screen name='profile' options={{ headerShown: false }} />
                  <Stack.Screen name='account/index' options={sheetOptions} />
                  <Stack.Screen
                    name='account/edit-profile'
                    options={{ title: 'Profile', presentation: 'modal' }}
                  />
                  <Stack.Screen
                    name='account/sign-in-details'
                    options={{ title: 'Sign-in details', presentation: 'modal' }}
                  />
                  <Stack.Screen name='account/emails' options={{ title: 'Emails' }} />
                  <Stack.Screen name='account/spotify' options={{ title: 'Spotify' }} />
                  <Stack.Screen name='account/help' options={{ title: 'Help and legal' }} />
                  <Stack.Screen
                    name='sign-in'
                    options={{ title: 'Sign in', presentation: 'modal' }}
                  />
                  <Stack.Screen
                    name='create-account'
                    options={{ title: 'Create an account', presentation: 'modal' }}
                  />
                  <Stack.Screen
                    name='reset-password'
                    options={{ title: 'Reset your password', presentation: 'modal' }}
                  />
                  <Stack.Screen name='pile/[id]' options={{ title: '' }} />
                  <Stack.Screen
                    name='pile/new'
                    options={{ title: 'Add to your pile', presentation: 'modal' }}
                  />
                  <Stack.Screen
                    name='reminders/new'
                    options={{ title: 'New reminder', presentation: 'modal' }}
                  />
                  <Stack.Screen name='music-reminders' options={{ title: 'Music reminders' }} />
                </Stack>
                <QueueToast />
              </ThemeProvider>
            </SpotifyConnectionProvider>
          </AuthProvider>
        </NowPlayingProvider>
      </SplashGate>
    </FontsLoadedBridge>
  )
}

function SplashGate({ children }: { children: React.ReactNode }) {
  const fontsReady = useFontsReady()
  useAtomMount(splashHideAtom)

  if (!fontsReady) return null

  return <>{children}</>
}
