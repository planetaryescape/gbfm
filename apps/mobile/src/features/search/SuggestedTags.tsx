import { useAtomRefresh, useAtomValue } from '@effect/atom-react'

import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { ResultView } from '@/components/ResultView'
import { tagsAtom } from '@/store/atoms/tags'

import { TagChips } from './TagChips'

export function SuggestedTags({
  title,
  detail,
}: {
  readonly title: string
  readonly detail: string
}) {
  const tags = useAtomValue(tagsAtom)
  const refresh = useAtomRefresh(tagsAtom)

  return (
    <EmptyState title={title} detail={detail}>
      <ResultView result={tags} onRetry={refresh} loading={<LoadingRows count={2} />}>
        {(items) => <TagChips tags={items.slice(0, 8)} />}
      </ResultView>
    </EmptyState>
  )
}
