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
  const identity = useMemo(() => ({ load }), [load])

  const current = useRef<{
    readonly identity: typeof identity
    controller: AbortController | null
    state: PageState<Item>
  } | null>(null)

  const [snapshot, setSnapshot] = useState<{
    readonly identity: typeof identity
    readonly state: PageState<Item>
  } | null>(null)

  useEffect(() => {
    const owner = {
      identity,
      controller: null,
      state: { items: [], nextOffset: 0, phase: 'loading' },
    } satisfies NonNullable<typeof current.current>

    current.current = owner

    return () => {
      current.current?.controller?.abort()
      current.current = null
    }
  }, [identity])

  const request = useCallback(
    (reset: boolean) => {
      const owner = current.current

      if (!owner || owner.identity !== identity) return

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
      setSnapshot({ identity, state: owner.state })
      void Effect.runPromiseExit(identity.load(offset).pipe(Effect.timeout('15 seconds')), {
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
        setSnapshot({ identity, state: owner.state })
      })
    },
    [identity],
  )

  const refresh = useCallback(() => {
    request(true)
    const owner = current.current

    return () => {
      if (owner?.identity !== identity) return
      owner.controller?.abort()
      owner.controller = null
    }
  }, [request, identity])

  const state: PageState<Item> =
    snapshot?.identity === identity
      ? snapshot.state
      : { items: [], nextOffset: 0, phase: 'loading' }

  return { ...state, refresh, loadMore: () => request(false) }
}
