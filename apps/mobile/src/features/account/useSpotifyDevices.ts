import {
  listSpotifyDevicesEffect,
  transferSpotifyPlaybackEffect,
  type UsableDevice,
} from '@gbfm/spotify'
import { useEffect, useEffectEvent, useRef, useState } from 'react'

import { spotifyLifecycle } from '@/spotify/runtime'
import { getPreferredSpotifyDeviceId, setPreferredSpotifyDeviceId } from '@/spotify/storage'

export function useSpotifyDevices() {
  const [devices, setDevices] = useState<ReadonlyArray<UsableDevice>>([])
  const [selectedId, setSelectedId] = useState(getPreferredSpotifyDeviceId)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const mounted = useRef(false)

  const load = () =>
    spotifyLifecycle
      .run(spotifyLifecycle.current(), listSpotifyDevicesEffect())
      .then((found) => {
        if (mounted.current && found !== undefined) {
          setDevices(found)
          setSelectedId(getPreferredSpotifyDeviceId())
        }
      })
      .catch(() => {
        if (mounted.current) setFailed(true)
      })
      .finally(() => {
        if (mounted.current) setLoading(false)
      })

  const refresh = () => {
    setLoading(true)
    setFailed(false)

    return load()
  }

  const loadFirst = useEffectEvent(() => void load())

  useEffect(() => {
    mounted.current = true
    loadFirst()

    return () => {
      mounted.current = false
    }
  }, [])

  const choose = async (device: UsableDevice | null) => {
    const nextId = device?.id ?? null
    setSelectedId(nextId)
    await setPreferredSpotifyDeviceId(nextId)

    if (!device || !devices.some(({ id, is_active }) => is_active && id !== device.id)) return

    try {
      await spotifyLifecycle.run(
        spotifyLifecycle.current(),
        transferSpotifyPlaybackEffect(device.id),
      )
    } catch {
      /* keep preference even if transfer fails */
    }
  }

  return { devices, selectedId, loading, failed, refresh, choose }
}
