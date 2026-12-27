import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import type { Show } from '@/api/shows'
import { LoadingBlock } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { SectionTitle } from '@/components/SectionTitle'
import { routes } from '@/navigation/routes'

import { RetryRow } from './RetryRow'
import { ShowLink } from './ShowLink'
import { TextLink } from './TextLink'

const HOME_SHOWS = 4

export function HomeShows<Failure>({
  result,
  onRetry,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<Show>, Failure>
  readonly onRetry: () => void
}) {
  const router = useRouter()

  return (
    <View>
      <SectionTitle>Shows</SectionTitle>
      {AsyncResult.isInitial(result) ? (
        <LoadingBlock height={96} radius={24} />
      ) : AsyncResult.isSuccess(result) && result.value.length === 0 ? (
        <EmptyState title='No shows yet' />
      ) : AsyncResult.isSuccess(result) ? (
        <>
          <View style={{ gap: 8 }}>
            {result.value.slice(0, HOME_SHOWS).map((show) => (
              <ShowLink key={show.id} show={show} />
            ))}
          </View>
          <TextLink label='All shows' onPress={() => router.push(routes.shows)} />
        </>
      ) : (
        <RetryRow title='Shows did not load' onRetry={onRetry} />
      )}
    </View>
  )
}
