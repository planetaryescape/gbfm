import type { AudioResponse } from '@gbfm/api/audio'
import { useCallback } from 'react'

import { useNowPlaying } from '@/audio/NowPlayingProvider'

export const useStartAt = (mix: typeof AudioResponse.Type) => {
  const { loadAndPlay } = useNowPlaying()

  return useCallback((seconds: number) => loadAndPlay(mix, seconds), [loadAndPlay, mix])
}
