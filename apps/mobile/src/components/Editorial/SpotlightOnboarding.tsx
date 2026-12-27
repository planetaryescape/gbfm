import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import {
  SpotifyConnectionState,
  useConnectSpotify,
  useSpotifyConnection,
} from '@/spotify/connection'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

export function SpotlightOnboarding() {
  const colors = useThemeColors()
  const connection = useSpotifyConnection((state) => state)
  const connect = useConnectSpotify()
  const connected = SpotifyConnectionState.$is('Connected')(connection)
  const connecting = SpotifyConnectionState.$is('Connecting')(connection)

  return (
    <View
      style={{ padding: 16, gap: 10, borderRadius: radii.surface, backgroundColor: colors.fill }}>
      <AppText variant='headline'>{connected ? 'Spotify connected' : 'Listen as you read'}</AppText>
      {connected ? (
        <AppText tone='dim'>
          Choose a record, play it below, or queue and save from the menu.
        </AppText>
      ) : (
        <>
          <AppText tone='dim'>
            Connect Spotify to play, queue and save the music in this post as you go. Playing needs
            Spotify Premium and an open Spotify app.
          </AppText>
          <Button
            label={connecting ? 'Connecting…' : 'Connect Spotify'}
            busy={connecting}
            onPress={() => void connect()}
          />
        </>
      )}
    </View>
  )
}
