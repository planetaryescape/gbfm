import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { minutesLabel } from '@/music/duration'
import { creatorNames, type SummarisedMix } from '@/music/mixSummary'

export function MixByline({
  mix,
  isNewest = false,
}: {
  readonly mix: SummarisedMix & { readonly id: string; readonly draft: boolean }
  readonly isNewest?: boolean
}) {
  const { track, duration } = useNowPlaying()
  const names = creatorNames(mix)
  const length = track?.id === mix.id && duration > 0 ? minutesLabel(duration) : null

  const line = [mix.draft ? 'Draft' : null, isNewest && names ? `New from ${names}` : names, length]
    .filter(Boolean)
    .join(', ')

  return line ? (
    <AppText variant='supporting' tone='dim'>
      {line}
    </AppText>
  ) : null
}
