import { AsyncResult } from 'effect/reactivity'
import { useEffect, useRef } from 'react'

import { useOptionalJourneys } from '@/observability/context'

type Finish = ReturnType<ReturnType<typeof useOptionalJourneys>['start']>

let appBootTracked = false

export const useHomeJourneys = <Item, Failure>(
  result: AsyncResult.AsyncResult<ReadonlyArray<Item>, Failure>,
) => {
  const journeys = useOptionalJourneys()
  const pending = useRef<ReadonlyArray<Finish>>([])

  useEffect(() => {
    const home = journeys.start('home.load')
    pending.current = appBootTracked ? [home] : [journeys.start('app.boot'), home]
    appBootTracked = true

    return () => {
      for (const finish of pending.current) finish('canceled')
      pending.current = []
    }
  }, [journeys])

  useEffect(() => {
    if (AsyncResult.isInitial(result)) return

    const outcome = AsyncResult.isFailure(result)
      ? 'failed'
      : result.value.length > 0
        ? 'succeeded'
        : 'empty'

    for (const finish of pending.current) finish(outcome)
    pending.current = []
  }, [result])
}
