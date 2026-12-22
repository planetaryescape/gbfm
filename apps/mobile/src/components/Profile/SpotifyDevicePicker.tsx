import {
  listSpotifyDevicesEffect,
  transferSpotifyPlaybackEffect,
  type UsableDevice,
} from '@gbfm/spotify'
import { useState } from 'react'
import { Text, TouchableOpacity, View } from 'react-native'

import { spotifyLifecycle } from '@/spotify/runtime'
import { getPreferredSpotifyDeviceId, setPreferredSpotifyDeviceId } from '@/spotify/storage'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

type Props = {
  readonly onNotice: (message: string) => void
}

export function SpotifyDevicePicker({ onNotice }: Props) {
  const colors = useThemeColors()
  const [devices, setDevices] = useState<ReadonlyArray<UsableDevice> | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(() => getPreferredSpotifyDeviceId())
  const [loading, setLoading] = useState(false)

  const refreshDevices = async () => {
    if (loading) return
    setLoading(true)

    try {
      const generation = spotifyLifecycle.current()
      const found = await spotifyLifecycle.run(generation, listSpotifyDevicesEffect())

      if (found !== undefined) {
        setDevices(found)
        setSelectedId(getPreferredSpotifyDeviceId())
      }
    } catch {
      onNotice('Could not load Spotify devices')
    } finally {
      setLoading(false)
    }
  }

  const chooseDevice = async (device: UsableDevice | null) => {
    const nextId = device?.id ?? null
    await setPreferredSpotifyDeviceId(nextId)
    setSelectedId(nextId)

    if (device && devices?.some((candidate) => candidate.is_active && candidate.id !== device.id)) {
      try {
        const generation = spotifyLifecycle.current()
        await spotifyLifecycle.run(generation, transferSpotifyPlaybackEffect(device.id))
      } catch {
        /* keep preference even if transfer fails */
      }
    }

    onNotice(
      device
        ? `Playback target set to ${device.name}`
        : 'Playback target set to automatic selection',
    )
  }

  return (
    <View
      style={{
        gap: 10,
        borderTopWidth: 1,
        borderTopColor: withAlpha(colors.muted, 0.25),
        paddingTop: 12,
      }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
        }}>
        <Text style={{ color: colors.strong, fontFamily: fonts.monoSemiBold, fontSize: 13 }}>
          Playback device
        </Text>
        <TouchableOpacity
          accessibilityRole='button'
          accessibilityLabel={
            devices === null ? 'Check Spotify devices' : 'Refresh Spotify devices'
          }
          disabled={loading}
          onPress={() => void refreshDevices()}
          style={{
            borderColor: withAlpha(colors.muted, 0.45),
            borderWidth: 1,
            borderRadius: 4,
            paddingHorizontal: 10,
            paddingVertical: 6,
            opacity: loading ? 0.6 : 1,
          }}>
          <Text style={{ color: colors.strong, fontFamily: fonts.mono, fontSize: 12 }}>
            {loading ? 'Checking...' : devices === null ? 'Check devices' : 'Refresh'}
          </Text>
        </TouchableOpacity>
      </View>

      {devices === null ? (
        <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 12 }}>
          {selectedId
            ? 'Using your saved Spotify device. Check devices to change or clear it.'
            : 'Automatic: uses your active Spotify device or this iPhone when awake.'}
        </Text>
      ) : (
        <View style={{ gap: 8 }}>
          <TouchableOpacity
            accessibilityRole='button'
            accessibilityLabel='Automatic Spotify playback target'
            onPress={() => void chooseDevice(null)}
            style={{
              borderColor: selectedId === null ? colors.strong : withAlpha(colors.muted, 0.3),
              borderWidth: 1,
              borderRadius: 4,
              paddingHorizontal: 12,
              paddingVertical: 10,
            }}>
            <Text style={{ color: colors.strong, fontFamily: fonts.monoSemiBold, fontSize: 12 }}>
              {selectedId === null ? '● ' : ''}Automatic (active or this iPhone)
            </Text>
          </TouchableOpacity>

          {devices.length === 0 ? (
            <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 12 }}>
              No awake Spotify devices found. Open Spotify on this iPhone or another device, then
              refresh.
            </Text>
          ) : (
            devices.map((device) => {
              const selected = selectedId === device.id

              return (
                <TouchableOpacity
                  key={device.id}
                  accessibilityRole='button'
                  accessibilityLabel={`Select ${device.name} for Spotify playback`}
                  onPress={() => void chooseDevice(device)}
                  style={{
                    borderColor: selected ? colors.strong : withAlpha(colors.muted, 0.3),
                    borderWidth: 1,
                    borderRadius: 4,
                    paddingHorizontal: 12,
                    paddingVertical: 10,
                  }}>
                  <Text
                    style={{ color: colors.strong, fontFamily: fonts.monoSemiBold, fontSize: 12 }}>
                    {selected ? '● ' : ''}
                    {device.name}
                  </Text>
                  <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 11 }}>
                    {device.type}
                    {device.is_active ? ' · active' : ''}
                  </Text>
                </TouchableOpacity>
              )
            })
          )}
        </View>
      )}
    </View>
  )
}
