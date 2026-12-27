import type { AudioResponse } from '@gbfm/api/audio'
import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { ListRow } from '@/components/ListRow'
import { SectionTitle } from '@/components/SectionTitle'
import { routes } from '@/navigation/routes'

import { RetryRow } from './RetryRow'

export function DraftMixes<Failure>({
  result,
  onRetry,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<typeof AudioResponse.Type>, Failure>
  readonly onRetry: () => void
}) {
  const { loadAndPlay } = useNowPlaying()
  const router = useRouter()

  if (AsyncResult.isFailure(result))
    return <RetryRow title='Your draft mixes did not load' onRetry={onRetry} />

  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null

  return (
    <View>
      <SectionTitle>Draft mixes</SectionTitle>
      {result.value.map((mix) => (
        <ListRow
          key={mix.id}
          title={mix.title}
          detail='Draft'
          trailing={null}
          accessibilityLabel={`Play draft mix ${mix.title}`}
          onPress={() => {
            loadAndPlay(mix)
            router.push(routes.player)
          }}
        />
      ))}
    </View>
  )
}
