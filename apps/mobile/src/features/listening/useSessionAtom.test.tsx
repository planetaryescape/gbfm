import { RegistryProvider, useAtomValue } from '@effect/atom-react'
import { Effect, Redacted } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import { act, createElement } from 'react'
import { createRoot } from 'test-renderer'
import { expect, test } from 'vitest'

import type { Session } from '@/store/useSession'

import { useSessionAtom } from './useSessionAtom'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const owner: Session = { identity: 'owner', token: Redacted.make('owner-token') }

const other: Session = { identity: 'other', token: Redacted.make('other-token') }

const publicPages = Atom.family((slug: string) =>
  Atom.make(Effect.succeed(slug === 'published' ? 'Published show' : null)),
)

const mountPage = (
  loadVisible: (slug: string, token: Redacted.Redacted) => Effect.Effect<string | null, string>,
) => {
  const root = createRoot()

  function Page({ slug, session }: { readonly slug: string; readonly session: Session | null }) {
    const result = useAtomValue(useSessionAtom(slug, session, publicPages, loadVisible))

    const title = AsyncResult.isSuccess(result)
      ? result.value
      : AsyncResult.isFailure(result)
        ? 'failed'
        : 'loading'

    return createElement('heading', { title })
  }

  return {
    show: (slug: string, session: Session | null) =>
      act(async () =>
        root.render(createElement(RegistryProvider, null, createElement(Page, { slug, session }))),
      ),
    displayed: () => root.container.queryAll((node) => node.type === 'heading')[0]?.props.title,
    unmount: () => act(async () => root.unmount()),
  }
}

test('same mounted page hides private data and ignores delayed results after account changes', async () => {
  const pending: Array<{ readonly token: string; readonly finish: (title: string) => void }> = []

  const page = mountPage((_slug, token) =>
    Effect.promise(
      () =>
        new Promise<string>((finish) => {
          pending.push({ token: Redacted.value(token), finish })
        }),
    ),
  )

  await page.show('draft', owner)
  await act(async () => pending[0]?.finish('Private show'))
  expect(page.displayed()).toBe('Private show')

  await page.show('draft', null)
  expect(page.displayed()).toBeNull()

  await page.show('draft', { ...owner })
  expect(page.displayed()).toBe('loading')

  await page.show('draft', other)
  await act(async () => pending[1]?.finish('Old account'))
  expect(page.displayed()).toBe('loading')
  await act(async () => pending[2]?.finish('Other account'))
  expect(page.displayed()).toBe('Other account')
  expect(pending.map((request) => request.token)).toEqual([
    'owner-token',
    'owner-token',
    'other-token',
  ])

  await page.show('another', other)
  expect(page.displayed()).toBe('loading')
  await page.unmount()
})

test('signed-out pages read only the public copy', async () => {
  const page = mountPage(() => Effect.die('the signed-in loader must not run'))

  await page.show('published', null)
  expect(page.displayed()).toBe('Published show')
  await page.unmount()
})

test('a failed authorized lookup is reported as a failure', async () => {
  const page = mountPage(() => Effect.fail('unavailable'))

  await page.show('draft', owner)
  expect(page.displayed()).toBe('failed')
  await page.unmount()
})
