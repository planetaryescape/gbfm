import { Alert, Text, TouchableOpacity, View } from 'react-native'

import {
  SpotifyConnectionState,
  useConnectSpotify,
  useDisconnectSpotify,
  useSpotifyConnection,
} from '@/spotify/connection'
import { SPOTIFY_GREEN } from '@/spotify/SpotifyIcon'
import { SpotifyToast, useSpotifyToast } from '@/spotify/SpotifyToast'
import { useThemeColors } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

import { SettingsSection } from './SettingsSection'
import { SpotifyDevicePicker } from './SpotifyDevicePicker'
import { SpotifyPasteAndPlay } from './SpotifyPasteAndPlay'

export function SpotifySection() {
  const connection = useSpotifyConnection((state) => state)
  const connect = useConnectSpotify()
  const disconnect = useDisconnectSpotify()
  const colors = useThemeColors()
  const { notice, notify } = useSpotifyToast()

  return (
    <View style={{ position: 'relative', gap: 16 }}>
      <SettingsSection title='Spotify account'>
        <View style={{ padding: 16 }}>
          {SpotifyConnectionState.$is('Bootstrapping')(connection) ? (
            <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 13 }}>
              Checking session...
            </Text>
          ) : SpotifyConnectionState.$is('Connected')(connection) ? (
            <View
              style={{
                gap: 12,
              }}>
              <View>
                <Text
                  style={{ color: colors.strong, fontFamily: fonts.monoSemiBold, fontSize: 14 }}>
                  {connection.profile?.display_name ?? connection.profile?.id ?? 'Connected'}
                </Text>
                <Text
                  style={{
                    color: colors.muted,
                    fontFamily: fonts.mono,
                    fontSize: 12,
                    marginTop: 2,
                  }}>
                  Connected for playback and music links
                </Text>
              </View>
              <TouchableOpacity
                accessibilityRole='button'
                accessibilityLabel='Disconnect Spotify'
                onPress={() =>
                  Alert.alert('Disconnect Spotify?', 'You can reconnect at any time.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Disconnect', style: 'destructive', onPress: disconnect },
                  ])
                }
                style={{
                  borderColor: colors.error,
                  borderWidth: 1,
                  borderRadius: 4,
                  paddingVertical: 10,
                  alignItems: 'center',
                }}>
                <Text style={{ color: colors.error, fontFamily: fonts.monoSemiBold, fontSize: 14 }}>
                  Disconnect
                </Text>
              </TouchableOpacity>

              <SpotifyDevicePicker onNotice={notify} />

              <SpotifyPasteAndPlay onNotice={notify} />
            </View>
          ) : (
            <TouchableOpacity
              accessibilityRole='button'
              accessibilityLabel='Connect Spotify'
              disabled={SpotifyConnectionState.$is('Connecting')(connection)}
              onPress={() => void connect()}
              style={{
                backgroundColor: SPOTIFY_GREEN,
                borderRadius: 4,
                paddingVertical: 14,
                alignItems: 'center',
                opacity: SpotifyConnectionState.$is('Connecting')(connection) ? 0.6 : 1,
              }}>
              <Text style={{ color: '#000', fontFamily: fonts.monoSemiBold, fontSize: 14 }}>
                {SpotifyConnectionState.$is('Connecting')(connection)
                  ? 'Connecting...'
                  : 'Connect Spotify'}
              </Text>
            </TouchableOpacity>
          )}

          {'error' in connection && connection.error ? (
            <Text
              style={{ color: colors.error, fontFamily: fonts.mono, fontSize: 12, marginTop: 8 }}>
              {connection.error}
            </Text>
          ) : null}
        </View>
      </SettingsSection>

      <SpotifyToast notice={notice} />
    </View>
  )
}
