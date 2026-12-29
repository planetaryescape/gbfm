import { useRouter } from 'expo-router'

import type { ShowEpisode } from '@/api/shows'
import { MixRow } from '@/components/MixRow'
import { parseMixTitle } from '@/music/mixTitle'
import { routes } from '@/navigation/routes'

const detailFor = (episode: ShowEpisode, showTitle: string | undefined) => {
  if (episode.draft) return 'Draft'

  return parseMixTitle(episode.title).number === null ? showTitle : undefined
}

export function EpisodeRow({
  episode,
  showTitle,
}: {
  readonly episode: ShowEpisode
  readonly showTitle: string | undefined
}) {
  const router = useRouter()
  const detail = detailFor(episode, showTitle)
  const open = () => router.push(routes.mix(episode.slug))

  return detail ? (
    <MixRow mix={episode} detail={detail} onPress={open} />
  ) : (
    <MixRow mix={episode} onPress={open} />
  )
}
