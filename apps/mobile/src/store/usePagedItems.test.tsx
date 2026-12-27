import { Effect } from 'effect'
import { act, createElement, useEffect } from 'react'
import { createRoot } from 'test-renderer'
import { expect, test } from 'vitest'

import { usePagedItems, type ItemsPage } from './usePagedItems'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

type Item = { readonly id: string }

const fixture = () => {
  const requests: Array<{
    readonly offset: number
    readonly signal: AbortSignal
    readonly finish: (page: ItemsPage<Item> | null) => void
  }> = []

  const load = (offset: number) =>
    Effect.promise(
      (signal) =>
        new Promise<ItemsPage<Item> | null>((finish) => {
          requests.push({ offset, signal, finish })
        }),
    ).pipe(Effect.flatMap((page) => (page ? Effect.succeed(page) : Effect.fail('offline'))))

  return { requests, load }
}

test('pages beyond 100, gates duplicates, retries the same offset, and cancels replaced owners', async () => {
  let current: ReturnType<typeof usePagedItems<Item, string>> | undefined
  const first = fixture()
  const second = fixture()

  function Harness({ load }: { readonly load: typeof first.load }) {
    const pages = usePagedItems(load)
    const { refresh } = pages
    useEffect(() => refresh(), [refresh])
    useEffect(() => {
      current = pages
    })

    return null
  }

  const mounted = createRoot()

  try {
    await act(async () => mounted.render(createElement(Harness, { load: first.load })))

    if (!current) throw new Error('Pages not mounted')
    await act(async () =>
      first.requests[0]?.finish({
        items: Array.from({ length: 100 }, (_, id) => ({ id: String(id) })),
        nextOffset: 100,
      }),
    )
    expect(current.items).toHaveLength(100)
    await act(async () => {
      current?.loadMore()
      current?.loadMore()
    })
    expect(first.requests.map(({ offset }) => offset)).toEqual([0, 100])
    await act(async () => first.requests[1]?.finish(null))
    expect(current.phase).toBe('more-failed')
    expect(current.items).toHaveLength(100)
    await act(async () => current?.loadMore())
    expect(first.requests[2]?.offset).toBe(100)
    await act(async () =>
      first.requests[2]?.finish({
        items: [{ id: '99' }, { id: '100' }, { id: '100' }],
        nextOffset: 103,
      }),
    )
    expect(current.items).toHaveLength(101)
    expect(current.items.at(-1)).toEqual({ id: '100' })
    await act(async () => current?.loadMore())
    expect(first.requests[3]?.offset).toBe(103)
    const previous = current
    await act(async () => mounted.render(createElement(Harness, { load: second.load })))
    expect(first.requests[3]?.signal.aborted).toBe(true)
    expect(current.items).toEqual([])
    await act(async () => {
      previous.loadMore()
      previous.refresh()()
    })
    expect(first.requests).toHaveLength(4)
    expect(second.requests).toHaveLength(1)
    expect(second.requests[0]?.signal.aborted).toBe(false)
    await act(async () =>
      first.requests[3]?.finish({ items: [{ id: 'private-first-account' }], nextOffset: null }),
    )
    expect(current.items).toEqual([])
    await act(async () => second.requests[0]?.finish(null))
    expect(current.phase).toBe('failed')
    await act(async () => current?.refresh())
    expect(second.requests[1]?.offset).toBe(0)
    await act(async () =>
      second.requests[1]?.finish({ items: [{ id: 'second-account' }], nextOffset: null }),
    )
    expect(current.items).toEqual([{ id: 'second-account' }])
    await act(async () => current?.loadMore())
    expect(second.requests).toHaveLength(2)
    await act(async () => current?.refresh())
    await act(async () => mounted.unmount())
    expect(second.requests[2]?.signal.aborted).toBe(true)
  } finally {
    await act(async () => mounted.unmount())
  }
})
