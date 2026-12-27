import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'

import { ChoiceRow } from './ChoiceRow'
import { FormError, FormNotice } from './FormMessage'
import { useSpotifyDevices } from './useSpotifyDevices'

export function SpotifyDevices() {
  const { devices, selectedId, loading, failed, refresh, choose } = useSpotifyDevices()
  const away = selectedId !== null && !devices.some(({ id }) => id === selectedId)

  return (
    <>
      <SettingsSection title='Play on'>
        <ChoiceRow
          title='Automatic'
          detail='The device already playing, or this phone.'
          selected={selectedId === null}
          onPress={() => void choose(null)}
        />
        {devices.map((device) => (
          <ChoiceRow
            key={device.id}
            title={device.name}
            {...(device.is_active ? { detail: 'Playing now' } : null)}
            selected={device.id === selectedId}
            onPress={() => void choose(device)}
          />
        ))}
        {away && !loading ? (
          <SettingsRow
            title='Your chosen device'
            detail='It is not awake. Open Spotify on it, or choose another.'
          />
        ) : null}
        <SettingsRow
          title={loading ? 'Looking for devices' : 'Look again'}
          {...(loading ? null : { onPress: () => void refresh() })}
        />
      </SettingsSection>
      <FormError
        message={failed ? 'Could not load your Spotify devices. Look again in a moment.' : null}
      />
      <FormNotice
        message={
          !loading && !failed && devices.length === 0
            ? 'Open Spotify on this phone or another device, then look again.'
            : null
        }
      />
    </>
  )
}
