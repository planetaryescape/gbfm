import { Alert } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { LoadingRows } from '@/components/LoadingRows'
import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'
import {
  SpotifyConnectionState,
  useConnectSpotify,
  useDisconnectSpotify,
  useSpotifyConnection,
} from '@/spotify/connection'

import { FormError } from './FormMessage'
import { FormScreen } from './FormScreen'
import { HeaderBack } from './HeaderAction'
import { SpotifyDevices } from './SpotifyDevices'
import { useClose } from './useClose'

function ConnectSpotify({
  connecting,
  error,
}: {
  readonly connecting: boolean
  readonly error: string | undefined
}) {
  const connect = useConnectSpotify()

  return (
    <>
      <AppText tone='dim'>
        Connect Spotify to play, queue and save the music you find in tweets and editorial.
      </AppText>
      <Button
        label='Connect Spotify'
        variant='primary'
        busy={connecting}
        onPress={() => void connect()}
      />
      <FormError message={error ?? null} />
    </>
  )
}

function ConnectedSpotify({ error }: { readonly error: string | undefined }) {
  const disconnect = useDisconnectSpotify()

  return (
    <>
      <SpotifyDevices />
      <SettingsSection>
        <SettingsRow
          title='Disconnect Spotify'
          destructive
          onPress={() =>
            Alert.alert('Disconnect Spotify?', 'You can reconnect at any time.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Disconnect', style: 'destructive', onPress: disconnect },
            ])
          }
        />
      </SettingsSection>
      <FormError message={error ?? null} />
    </>
  )
}

export function SpotifyScreen() {
  const connection = useSpotifyConnection((state) => state)
  const close = useClose()

  return (
    <FormScreen>
      <HeaderBack onPress={close} />
      {SpotifyConnectionState.$match(connection, {
        Bootstrapping: () => <LoadingRows count={3} />,
        Connecting: () => <ConnectSpotify connecting error={undefined} />,
        Disconnected: ({ error }) => <ConnectSpotify connecting={false} error={error} />,
        Connected: ({ error }) => <ConnectedSpotify error={error} />,
      })}
    </FormScreen>
  )
}
