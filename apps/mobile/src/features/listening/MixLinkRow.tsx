import { useRouter } from 'expo-router'

import type { Show } from '@/api/shows'
import { MixRow } from '@/components/MixRow'
import { parseMixTitle } from '@/music/mixTitle'
import { routes } from '@/navigation/routes'
import type { Mix } from '@/store/atoms/mixes'

import { showOf } from './showOf'

export function MixLinkRow({
  mix,
  shows,
}: {
  readonly mix: Mix
  readonly shows: ReadonlyArray<Show>
}) {
  const router = useRouter()
  const show = parseMixTitle(mix.title).number === null ? showOf(mix, shows) : undefined
  const open = () => router.push(routes.mix(mix.slug))

  return show ? (
    <MixRow mix={mix} detail={show.title} onPress={open} />
  ) : (
    <MixRow mix={mix} onPress={open} />
  )
}
