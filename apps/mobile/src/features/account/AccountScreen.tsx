import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { ScrollScreen } from '@/components/ScrollScreen'
import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'
import { routes } from '@/navigation/routes'
import { SpotifyConnectionState, useSpotifyConnection } from '@/spotify/connection'
import { useAuthStore } from '@/store/auth'

import { AccountHeader, SignedOutHeader } from './AccountHeader'
import { AppearanceRow } from './AppearanceRow'
import { useClose } from './useClose'
import { useSignOut } from './useSignOut'

const spotifyStatus = SpotifyConnectionState.$match({
  Bootstrapping: () => 'Checking',
  Connecting: () => 'Connecting',
  Connected: () => 'Connected',
  Disconnected: () => 'Not connected',
})

export function AccountScreen() {
  const user = useAuthStore((state) => state.user)
  const connection = useSpotifyConnection(spotifyStatus)
  const router = useRouter()
  const signOut = useSignOut(useClose())

  return (
    <ScrollScreen hasHeader={false}>
      <View style={{ gap: 12, paddingTop: 28 }}>
        {user ? <AccountHeader user={user} /> : <SignedOutHeader />}
        <SettingsSection>
          <AppearanceRow />
          {user ? <SettingsRow title='Emails' onPress={() => router.push(routes.emails)} /> : null}
          {user ? (
            <SettingsRow title='Tweet drafts' onPress={() => router.push(routes.writing)} />
          ) : null}
          <SettingsRow
            title='Spotify'
            value={connection}
            onPress={() => router.push(routes.spotify)}
          />
        </SettingsSection>
        <SettingsSection>
          <SettingsRow title='Help and legal' onPress={() => router.push(routes.help)} />
        </SettingsSection>
        {user ? (
          <SettingsSection>
            <SettingsRow title='Sign out' destructive onPress={signOut} />
          </SettingsSection>
        ) : null}
      </View>
    </ScrollScreen>
  )
}
