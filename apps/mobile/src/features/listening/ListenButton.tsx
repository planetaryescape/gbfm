import type { AudioResponse } from '@gbfm/api/audio'
import { useRouter } from 'expo-router'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { Button } from '@/components/Button'
import { mixSummary } from '@/music/mixSummary'
import { routes } from '@/navigation/routes'
import { useIsOffline } from '@/store/useIsOffline'

import { listenLabel } from './listenAction'
import { useSavedPosition } from './useSavedPosition'

export function ListenButton({ mix }: { readonly mix: typeof AudioResponse.Type }) {
  const { track, isPlaying, isBuffering, isLoaded, currentTime, loadAndPlay, togglePlayback } =
    useNowPlaying()

  const router = useRouter()
  const offline = useIsOffline()
  const isCurrent = track?.id === mix.id
  const isLoading = isCurrent && (isBuffering || !isLoaded)
  const saved = useSavedPosition(mix, isCurrent)
  const position = isCurrent ? currentTime : saved
  const label = listenLabel({ isCurrent, isPlaying, isLoading, position })

  const press = () => {
    if (isCurrent) {
      togglePlayback()

      return
    }

    loadAndPlay(mix)
    router.push(routes.player)
  }

  return (
    <Button
      label={label}
      accessibilityLabel={`${label}, ${mixSummary(mix).title}`}
      variant='primary'
      busy={isLoading && !offline}
      disabled={offline && (isLoading || !isCurrent)}
      onPress={press}
    />
  )
}
