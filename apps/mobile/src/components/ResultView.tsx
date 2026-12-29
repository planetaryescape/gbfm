import { AsyncResult } from 'effect/reactivity'
import type { ReactNode } from 'react'

import { LoadingRows } from './LoadingRows'
import { ErrorState } from './MessageState'

export function ResultView<Value, Failure>({
  result,
  onRetry,
  loading,
  children,
}: {
  readonly result: AsyncResult.AsyncResult<Value, Failure>
  readonly onRetry: () => void
  readonly loading?: ReactNode
  readonly children: (value: Value) => ReactNode
}) {
  if (AsyncResult.isSuccess(result)) return children(result.value)

  return AsyncResult.isInitial(result) || AsyncResult.isWaiting(result) ? (
    loading === undefined ? (
      <LoadingRows />
    ) : (
      loading
    )
  ) : (
    <ErrorState onRetry={onRetry} />
  )
}
