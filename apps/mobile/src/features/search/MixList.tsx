import { useRouter } from 'expo-router'

import { MixRow } from '@/components/MixRow'
import { routes } from '@/navigation/routes'

import type { ListedMix } from './catalogue'

export function MixList({
  mixes,
  onOpen,
}: {
  readonly mixes: ReadonlyArray<ListedMix>
  readonly onOpen?: () => void
}) {
  const router = useRouter()

  return mixes.map((mix) => (
    <MixRow
      key={mix.id}
      mix={mix}
      onPress={() => {
        onOpen?.()
        router.push(routes.mix(mix.slug))
      }}
    />
  ))
}
