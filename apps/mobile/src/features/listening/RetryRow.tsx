import { ListRow } from '@/components/ListRow'

export function RetryRow({
  title,
  onRetry,
}: {
  readonly title: string
  readonly onRetry: () => void
}) {
  return <ListRow title={title} detail='Tap to try again' trailing={null} onPress={onRetry} />
}
