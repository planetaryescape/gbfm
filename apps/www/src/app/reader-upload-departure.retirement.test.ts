import { Router } from '@effect/ui'
import { Locator, TestHost } from '@effect/ui/testing'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { RoutedApplicationNoDeps } from './routed-application'
import { documents, routedLayer } from './routed-feature-lifetime.test-support'
import { runReaderLifetime } from './routed-reader-lifetime.test-support'

describe('retired mix upload routes', () => {
  it.each(['/mix-upload', '/new/mix'])(
    'never mounts an uploader at %s, including after navigation back',
    async (path) => {
      const fixture = documents(path)
      const requests: Array<string> = []

      const fetch: typeof globalThis.fetch = async (input) => {
        const url = new URL(input instanceof Request ? input.url : input, fixture.props.url)
        requests.push(url.pathname)

        return new Response(null, { status: 404 })
      }

      await runReaderLifetime(
        { layer: routedLayer(fixture, fetch) },
        Effect.gen(function* () {
          const router = yield* Router.Router
          const root = yield* TestHost.mount(RoutedApplicationNoDeps, fixture.props)
          yield* TestHost.settle

          expect(root.query(Locator.attr('accept', 'audio/*'))).toBeUndefined()
          expect(root.query(Locator.attr('name', 'title'))).toBeUndefined()
          expect(root.query(Locator.attr('action', '/actions/creator/save'))).toBeUndefined()
          expect(root.text()).toContain('Page not found')

          yield* router.navigate('/mixes')
          yield* TestHost.settle
          yield* router.navigate(path)
          yield* TestHost.settle

          expect(root.text()).toContain('Page not found')
          expect(root.query(Locator.attr('accept', 'audio/*'))).toBeUndefined()
          expect(requests).toEqual([])
        }),
      )
    },
  )
})
