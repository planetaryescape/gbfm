import { act, createElement } from 'react'
import { createRoot } from 'test-renderer'
import { expect, test } from 'vitest'

import { ShowTitle, useShowTitle } from './useShowTitle'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

test('same mounted show header hides old data and ignores delayed results after account changes', async () => {
  const pending: Array<(value: { _tag: 'Ready'; title: string; draft: boolean }) => void> = []

  const load = () =>
    new Promise<{ _tag: 'Ready'; title: string; draft: boolean }>((resolve) => {
      pending.push(resolve)
    })

  const root = createRoot()

  function Harness({
    identity,
    token,
  }: {
    readonly identity: string | null
    readonly token: string | null
  }) {
    const title = useShowTitle('draft', undefined, identity, token, load)

    return createElement('heading', { title })
  }

  const displayed = () => root.container.queryAll((node) => node.type === 'heading')[0]?.props.title

  await act(async () =>
    root.render(createElement(Harness, { identity: 'owner', token: 'owner-token' })),
  )
  await act(async () => pending[0]?.(ShowTitle.Ready({ title: 'Private show', draft: true })))
  expect(displayed()).toBe('Private show · Draft')
  await act(async () => root.render(createElement(Harness, { identity: null, token: null })))
  expect(displayed()).toBe('')
  await act(async () =>
    root.render(createElement(Harness, { identity: 'owner', token: 'owner-token' })),
  )
  expect(displayed()).toBe('')
  await act(async () =>
    root.render(createElement(Harness, { identity: 'other', token: 'other-token' })),
  )
  await act(async () => pending[1]?.(ShowTitle.Ready({ title: 'Old account', draft: true })))
  expect(displayed()).toBe('')
  await act(async () => pending[2]?.(ShowTitle.Ready({ title: 'Other account', draft: true })))
  expect(displayed()).toBe('Other account · Draft')
  await act(async () => root.unmount())
})

test('a failed authorized show lookup displays an unavailable header', async () => {
  const root = createRoot()
  const load = async () => ShowTitle.Unavailable({ reason: 'unavailable' })

  function Harness() {
    const title = useShowTitle('draft', undefined, 'owner', 'fixture-token', load)

    return createElement('heading', { title })
  }

  await act(async () => root.render(createElement(Harness)))
  expect(root.container.queryAll((node) => node.type === 'heading')[0]?.props.title).toBe(
    'Show unavailable',
  )
  await act(async () => root.unmount())
})
