import { Effect, Exit } from 'effect'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

export type ItemsPage<Item> = {
  readonly items: ReadonlyArray<Item>
  readonly nextOffset: number | null
}

type PageState<Item> = {
  readonly items: ReadonlyArray<Item>
  readonly nextOffset: number | null
  readonly phase: 'loading' | 'failed' | 'ready' | 'loading-more' | 'more-failed'
}

export function usePagedItems<Item extends { readonly id: string }, Failure>(
  load: (offset: number) => Effect.Effect<ItemsPage<Item>, Failure>,
) {
  const owner = useMemo<{
    controller: AbortController | null
    state: PageState<Item>
  }>(
    () => ({
      controller: null,
      state: { items: [], nextOffset: 0, phase: 'loading' },
    }),
    [load],
  )
  const current = useRef(owner)
  current.current = owner
  const [, render] = useState(0)

  useEffect(() => () => owner.controller?.abort(), [owner])

  const request = useCallback(
    (reset: boolean) => {
      if (current.current !== owner) return
      if (reset) owner.controller?.abort()
      else if (owner.controller || owner.state.nextOffset === null) return
      const offset = reset ? 0 : owner.state.nextOffset

      if (offset === null) return
      const controller = new AbortController()
      owner.controller = controller
      const previous = reset ? [] : owner.state.items
      owner.state = {
        items: previous,
        nextOffset: offset,
        phase: offset === 0 ? 'loading' : 'loading-more',
      }
      render((value) => value + 1)
      void Effect.runPromiseExit(load(offset).pipe(Effect.timeout('15 seconds')), {
        signal: controller.signal,
      }).then((exit) => {
        if (controller.signal.aborted || current.current !== owner) return
        owner.controller = null

        if (Exit.isSuccess(exit)) {
          const seen = new Set(previous.map(({ id }) => id))
          const added = exit.value.items.filter(({ id }) => {
            if (seen.has(id)) return false
            seen.add(id)

            return true
          })
          owner.state = {
            items: [...previous, ...added],
            nextOffset: exit.value.nextOffset,
            phase: 'ready',
          }
        } else
          owner.state = {
            items: previous,
            nextOffset: offset,
            phase: offset === 0 ? 'failed' : 'more-failed',
          }
        render((value) => value + 1)
      })
    },
    [load, owner],
  )

  const refresh = useCallback(() => {
    request(true)

    return () => {
      owner.controller?.abort()
      owner.controller = null
    }
  }, [request, owner])

  return { ...owner.state, refresh, loadMore: () => request(false) }
}
