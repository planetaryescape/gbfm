import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { View } from 'react-native'

import { prefetchEditorial, type EditorialSummary } from '@/api/editorials'
import { Artwork } from '@/components/Artwork'
import { ListRow } from '@/components/ListRow'
import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { SectionTitle } from '@/components/SectionTitle'
import { routes } from '@/navigation/routes'

import { RetryRow } from './RetryRow'
import { TextLink } from './TextLink'

const HOME_EDITORIALS = 3

function EditorialRow({ editorial }: { readonly editorial: EditorialSummary }) {
  const router = useRouter()

  return (
    <ListRow
      title={editorial.title}
      detail={editorial.creators.map((creator) => creator.name).join(', ')}
      leading={<Artwork slug={editorial.slug} thumbnailUrl={editorial.thumbnailUrl} size={60} />}
      trailing={null}
      onPress={() => router.push(routes.editorial(editorial.slug))}
    />
  )
}

export function HomeEditorial<Failure>({
  result,
  onRetry,
}: {
  readonly result: AsyncResult.AsyncResult<ReadonlyArray<EditorialSummary>, Failure>
  readonly onRetry: () => void
}) {
  const router = useRouter()
  const latestSlug = AsyncResult.isSuccess(result) ? result.value[0]?.slug : undefined

  useEffect(() => {
    if (latestSlug) prefetchEditorial(latestSlug)
  }, [latestSlug])

  return (
    <View>
      <SectionTitle>Editorial</SectionTitle>
      {AsyncResult.isInitial(result) ? (
        <LoadingRows count={2} />
      ) : AsyncResult.isSuccess(result) && result.value.length === 0 ? (
        <EmptyState title='No editorial yet' />
      ) : AsyncResult.isSuccess(result) ? (
        <>
          {result.value.slice(0, HOME_EDITORIALS).map((editorial) => (
            <EditorialRow key={editorial.id} editorial={editorial} />
          ))}
          <TextLink label='All editorial' onPress={() => router.push(routes.editorials)} />
        </>
      ) : (
        <RetryRow title='Editorial did not load' onRetry={onRetry} />
      )}
    </View>
  )
}
