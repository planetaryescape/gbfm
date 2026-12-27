import { useAtomValue } from '@effect/atom-react'
import { Option, Predicate } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import type { ReactNode } from 'react'

import { LoadingRows } from '@/components/LoadingRows'
import { ErrorState } from '@/components/MessageState'
import { SignInPrompt } from '@/components/SignInPrompt'

import { failureOf, type AccountData } from './accountData'

export function AccountDataView<Value>({
  data,
  onRetry,
  children,
}: {
  readonly data: AccountData<Value>
  readonly onRetry: () => void
  readonly children: (value: Value) => ReactNode
}) {
  const result = useAtomValue(data.view)
  const error = failureOf(result)

  if (Option.isSome(error) && Predicate.isTagged(error.value, 'LibrarySessionExpired'))
    return (
      <SignInPrompt
        title='Your session expired'
        detail='Sign in again to see your library. Nothing has been lost.'
      />
    )

  const value = AsyncResult.value(result)

  if (Option.isSome(value))
    return (
      <>
        {AsyncResult.isFailure(result) ? (
          <ErrorState
            title='Could not refresh your library'
            detail='Showing the last loaded version.'
            onRetry={onRetry}
          />
        ) : null}
        {children(value.value)}
      </>
    )

  return AsyncResult.isInitial(result) || AsyncResult.isWaiting(result) ? (
    <LoadingRows />
  ) : (
    <ErrorState onRetry={onRetry} />
  )
}
