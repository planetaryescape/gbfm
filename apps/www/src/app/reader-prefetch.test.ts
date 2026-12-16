import { Router } from '@effect/ui'
import { HtmlServer } from '@effect/ui/html'
import { Locator, TestHost } from '@effect/ui/testing'
import { Effect, Layer, Option, Schema } from 'effect'
import { HttpClient } from 'effect/http'
import { AsyncResult } from 'effect/reactivity'
import { describe, expect, it } from 'vitest'

import { PageDocument } from '../domain/page'
import { nativePlayerServerLayer } from '../features/player/provider'
import { neighbours, screen } from '../features/reader/fixtures.test-support'
import { browserPageLayer } from './page-query'
import { PublicReaderScreen } from './public-reader-screen'
import { readerNeighbourPageArgs } from './reader-prefetch'
import { AppRoute } from './route'
import {
  RoutedApplication,
  RoutedApplicationMessage,
  RoutedApplicationUnprovided,
} from './routed-application'
import {
  activateRenderedReader,
  makeReaderLifetimeFixture,
  pumpReaderUntil,
  readerDocument,
  readerResponse,
  readerState,
  runReaderLifetime,
} from './routed-reader-lifetime.test-support'

describe('routed Reader neighbour prefetch', () => {
  it('filters retained neighbours without excluding uncached neighbours', () => {
    const url = new URL('https://preview.example.test/tweet/b')

    const page = Schema.decodeUnknownSync(PageDocument)({
      ...readerDocument('/tweet/b'),
      neighbours,
    })

    const args = (slug: string) => ({ origin: url.origin, realm: 'realm', slug })

    expect(readerNeighbourPageArgs(page, url, 'realm')).toEqual([args('a'), args('c')])
    expect(readerNeighbourPageArgs(page, url, 'realm', ['a'])).toEqual([args('c')])
    expect(readerNeighbourPageArgs(page, url, 'realm', ['a', 'c'])).toEqual([])
  })

  it.each(['anonymous', 'signed-in'])(
    'retains %s unread indicators as display only while the destination is pending',
    async (kind) => {
      const fixture = makeReaderLifetimeFixture('/tweet/b')

      const principal =
        kind === 'signed-in'
          ? { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
          : null

      const pending = Promise.withResolvers<Response>()
      fixture.pages.set('/tweet/b', [
        Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
      ])
      fixture.pages.set('/tweet/a', [pending.promise])

      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          const router = yield* Router.Router

          const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
            ...fixture.props,
            identity: { principalId: principal?.id ?? null, known: true, epoch: 0 },
          })

          yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
          expect(activateRenderedReader(root, '/tweet/b', principal?.id ?? 'anonymous')).toBe(true)
          yield* TestHost.settle
          yield* router.navigate('/tweet/a')
          yield* pumpReaderUntil(
            () => root.query(Locator.attr('data-reader-preview', 'a')) !== undefined,
          )

          const counts = root.all(Locator.attr('class', 'reader-unread-count tabular-nums'))
          expect(counts.some((node) => Locator.textOf(node) === '2')).toBe(true)
          expect(
            root.query(
              Locator.attr('class', 'reader-latest-dot size-1.5 rounded-full bg-foreground'),
            ),
          ).toBeDefined()
          expect(root.query(Locator.attr('aria-label', 'Next unread (older)'))).toBeUndefined()
          expect(root.query(Locator.attr('aria-label', 'Next unread (newer)'))).toBeUndefined()
          expect(root.model()?.pending).toBe(true)
          pending.resolve(Response.json({ ...readerDocument('/tweet/a'), principal }))
          yield* TestHost.settle
        }),
      )
    },
  )

  it('does not refetch a neighbour already retained in public history', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])
    fixture.pages.set('/tweet/a', [
      Response.json({
        ...readerDocument('/tweet/a'),
        neighbours: { ...neighbours, older: null, newer: 'b' },
      }),
    ])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router
        const root = yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        expect(activateRenderedReader(root, '/tweet/b')).toBe(true)
        yield* TestHost.settle
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(
          () => !root.model()?.pending && root.model()?.readerPath === '/tweet/a',
        )
        yield* TestHost.settle

        expect(fixture.screenRequests.filter((request) => request.slug === 'b')).toEqual([])
        expect(fixture.pageRequests.filter((path) => path === '/tweet/a')).toHaveLength(1)
      }),
    )
  })

  it.each(['anonymous', 'signed-in'])(
    'shows a warm public destination while %s navigation waits',
    async (kind) => {
      const fixture = makeReaderLifetimeFixture('/tweet/b')

      const principal =
        kind === 'signed-in'
          ? { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
          : null

      const identity = { principalId: principal?.id ?? null, known: true, epoch: 0 }
      const pending = Promise.withResolvers<Response>()
      fixture.pages.set('/tweet/b', [
        Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
      ])
      fixture.pages.set('/tweet/a', [pending.promise])

      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          const router = yield* Router.Router

          const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
            ...fixture.props,
            identity,
          })

          yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
          yield* TestHost.settle
          yield* router.navigate('/tweet/a')
          yield* pumpReaderUntil(
            () => root.query(Locator.attr('data-reader-preview', 'a')) !== undefined,
          )
          expect(root.model()?.pending).toBe(true)
          expect(root.query(Locator.attr('href', '/tweet/b'))).toBeDefined()
          expect(fixture.pageRequests.filter((path) => path === '/tweet/a')).toHaveLength(1)
          expect(fixture.apiRequests.filter((path) => path.endsWith('/seen'))).toEqual([])
          expect(fixture.writes).toEqual([])
          pending.resolve(Response.json({ ...readerDocument('/tweet/a'), principal }))
          yield* TestHost.settle
          expect(root.model()?.pending).toBe(false)
          expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeUndefined()
        }),
      )
    },
  )

  it('shows a guarded outgoing projection before any signed-in prefetch resolves', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
    const pendingPage = Promise.withResolvers<Response>()
    const pendingScreen = Promise.withResolvers<Response>()
    const otherScreen = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [
      Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
    ])
    fixture.pages.set('/tweet/a', [pendingPage.promise])
    fixture.screens.set('a', [pendingScreen.promise])
    fixture.screens.set('c', [otherScreen.promise])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity: { principalId: principal.id, known: true, epoch: 0 },
        })

        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(
          () => root.query(Locator.attr('data-reader-preview', 'b')) !== undefined,
        )
        expect(root.model()?.pending).toBe(true)
        expect(fixture.writes).toEqual([])
        pendingScreen.resolve(Response.json(screen('a')))
        yield* pumpReaderUntil(
          () => root.query(Locator.attr('data-reader-preview', 'a')) !== undefined,
        )
        pendingPage.resolve(Response.json({ ...readerDocument('/tweet/a'), principal }))
        yield* TestHost.settle
      }),
    )
  })

  it.each(['post', 'root', 'quote'])(
    'never projects an outgoing screen with a draft %s',
    async (part) => {
      const fixture = makeReaderLifetimeFixture('/tweet/b')
      const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
      const source = screen('b')
      const draft = { ...source.post, draft: true }
      const tweet = { ...source, [part]: draft }
      const pendingPage = Promise.withResolvers<Response>()
      const pendingScreen = Promise.withResolvers<Response>()
      fixture.pages.set('/tweet/b', [
        Response.json({ ...readerDocument('/tweet/b'), neighbours, principal, tweet }),
      ])
      fixture.pages.set('/tweet/a', [pendingPage.promise])
      fixture.screens.set('a', [pendingScreen.promise])

      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          const router = yield* Router.Router

          const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
            ...fixture.props,
            identity: { principalId: principal.id, known: true, epoch: 0 },
          })

          yield* pumpReaderUntil(() => root.model()?.readerPath === '/tweet/b')
          yield* router.navigate('/tweet/a')
          yield* pumpReaderUntil(() => fixture.pageRequests.includes('/tweet/a'))
          expect(root.query(Locator.attr('data-reader-preview', 'b'))).toBeUndefined()
          expect(root.model()?.outgoingPublic).toBeNull()
          expect(fixture.writes).toEqual([])
          pendingPage.resolve(Response.json({ ...readerDocument('/tweet/a'), principal }))
          pendingScreen.resolve(Response.json(screen('a')))
          yield* TestHost.settle
        }),
      )
    },
  )

  it('keeps a verified destination and retry visible after signed-in transport failure', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
    const retry = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [
      Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
    ])
    fixture.pages.set('/tweet/a', [new Error('offline'), retry.promise])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity: { principalId: principal.id, known: true, epoch: 0 },
        })

        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        yield* TestHost.settle
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(
          () => !root.model()?.pending && fixture.pageRequests.includes('/tweet/a'),
        )
        expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeDefined()
        expect(root.query(Locator.text('Retry', { exact: true }))).toBeDefined()
        expect(fixture.writes).toEqual([])
        Locator.fire(root.get(Locator.text('Retry', { exact: true })), 'click')
        yield* pumpReaderUntil(() => root.model()?.pending === true)
        expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeDefined()
        retry.resolve(Response.json({ ...readerDocument('/tweet/a'), principal }))
        yield* TestHost.settle
      }),
    )
  })

  it.each([403, 404])('does not retain a preview after a signed-in %s response', async (status) => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
    fixture.pages.set('/tweet/b', [
      Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
    ])
    fixture.pages.set('/tweet/a', [
      Response.json({ ...readerDocument('/tweet/a', status), principal }, { status }),
    ])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity: { principalId: principal.id, known: true, epoch: 0 },
        })

        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        yield* TestHost.settle
        yield* router.navigate('/tweet/a')
        yield* TestHost.settle
        expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeUndefined()
        expect(root.query(Locator.attr('data-reader-preview', 'b'))).toBeUndefined()
      }),
    )
  })

  it('clears the public projection on a 401 authentication recheck', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
    const recheck = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [
      Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
    ])
    fixture.pages.set('/tweet/a', [readerResponse('/tweet/a', 401), recheck.promise])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity: { principalId: principal.id, known: true, epoch: 0 },
        })

        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        yield* TestHost.settle
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(
          () => fixture.pageRequests.filter((path) => path === '/tweet/a').length === 2,
        )
        expect(root.model()?.outgoingPublic).toBeNull()
        expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeUndefined()
        expect(root.query(Locator.attr('data-reader-preview', 'b'))).toBeUndefined()
        recheck.resolve(readerResponse('/tweet/a'))
        yield* TestHost.settle
      }),
    )
  })

  it('does not show a failed tweet preview after navigating to another route', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }
    const nextPage = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [
      Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
    ])
    fixture.pages.set('/tweet/a', [new Error('offline')])
    fixture.pages.set('/about', [nextPage.promise])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity: { principalId: principal.id, known: true, epoch: 0 },
        })

        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        yield* TestHost.settle
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(
          () => root.query(Locator.attr('data-reader-preview', 'a')) !== undefined,
        )
        yield* pumpReaderUntil(() => !root.model()?.pending)
        yield* router.navigate('/about')
        yield* pumpReaderUntil(() => fixture.pageRequests.includes('/about'))
        expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeUndefined()
        expect(root.query(Locator.attr('data-reader-preview', 'b'))).toBeUndefined()
        expect(root.model()?.outgoingPublic).toBeNull()
        nextPage.resolve(readerResponse('/about'))
        yield* TestHost.settle
      }),
    )
  })

  it('does not show a late public screen for a superseded destination', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const lateScreen = Promise.withResolvers<Response>()
    const latePage = Promise.withResolvers<Response>()
    const nextPage = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])
    fixture.pages.set('/tweet/a', [latePage.promise])
    fixture.pages.set('/tweet/c', [nextPage.promise])
    fixture.screens.set('a', [lateScreen.promise])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router
        const root = yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)

        yield* pumpReaderUntil(() => fixture.screenRequests.length === 2)
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(() => fixture.pageRequests.includes('/tweet/a'))
        yield* router.navigate('/tweet/c')
        yield* pumpReaderUntil(
          () => root.query(Locator.attr('data-reader-preview', 'c')) !== undefined,
        )
        lateScreen.resolve(Response.json(screen('a')))
        latePage.resolve(readerResponse('/tweet/a'))
        yield* TestHost.settle
        expect(root.query(Locator.attr('data-reader-preview', 'a'))).toBeUndefined()
        expect(root.query(Locator.attr('data-reader-preview', 'c'))).toBeDefined()
        expect(fixture.writes).toEqual([])
        nextPage.resolve(readerResponse('/tweet/c'))
        yield* TestHost.settle
      }),
    )
  })

  it('server-renders only the current document without neighbour reads or visits', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])

    const rendered = await runReaderLifetime(
      {
        layer: Layer.mergeAll(
          browserPageLayer(fixture.props.url, fixture.props.realm, async (input) => {
            fixture.pageRequests.push(new URL(new Request(input).url).pathname)

            return Response.json({ ...readerDocument('/tweet/b'), neighbours })
          }),
          Router.static({ routes: AppRoute, url: '/tweet/b' }),
          nativePlayerServerLayer,
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die(new Error('Unexpected SSR API read'))),
          ),
        ),
      },
      HtmlServer.renderToHtml(RoutedApplication, fixture.props, { budget: '5 seconds' }),
    )

    expect(rendered.html).toContain('data-tweet-swipe="b"')
    expect(fixture.pageRequests).toEqual(['/tweet/b'])
    expect(fixture.apiRequests).toEqual([])
    expect(fixture.writes).toEqual([])
  })

  it('loads public screens without rendering or recording either neighbour as a visit', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const root = yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
        yield* TestHost.settle
        expect(fixture.pageRequests).toEqual(['/tweet/b'])
        expect(fixture.screenRequests.map((request) => request.slug).toSorted()).toEqual(['a', 'c'])
        expect(fixture.screenRequests.every((request) => request.credentials === 'omit')).toBe(true)
        expect(fixture.writes).toEqual([])
        expect(fixture.apiRequests).toEqual([])
        expect(readerState(root).props.screen?.post.slug).toBe('b')
        expect(readerState(root).model.current).toBeNull()

        const owned = {
          slug: 'a',
          origin: fixture.props.url.origin,
          realm: fixture.props.realm,
        }

        expect(root.entry(PublicReaderScreen, owned)).toBeDefined()
        expect(root.entry(PublicReaderScreen, { ...owned, realm: 'another-realm' })).toBeUndefined()

        expect(activateRenderedReader(root, '/tweet/b')).toBe(true)
        yield* TestHost.settle
        expect(fixture.writes).toEqual([{ identity: 'anonymous', slug: 'b' }])
        expect(fixture.apiRequests.filter((path) => path.endsWith('/seen'))).toEqual([
          'POST /api/content/posts/micro/b/seen',
        ])
        expect(fixture.pageRequests).toEqual(['/tweet/b'])
      }),
    )
  })

  it.each([
    { principalId: null, known: false, epoch: 3 },
    { principalId: 'owner-a', known: true, epoch: 4 },
  ])(
    'only prefetches after a known document for bootstrap identity $principalId/$known',
    async (identity) => {
      const fixture = makeReaderLifetimeFixture('/tweet/b')

      const principal =
        identity.principalId === null
          ? null
          : { id: identity.principalId, name: 'Owner A', username: 'owner-a', role: null }

      fixture.pages.set('/tweet/b', [
        Response.json({ ...readerDocument('/tweet/b'), neighbours, principal }),
      ])

      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          yield* TestHost.mount(RoutedApplicationUnprovided, { ...fixture.props, identity })
          yield* TestHost.settle
          expect(fixture.pageRequests).toEqual(['/tweet/b'])
          expect(fixture.writes).toEqual([])
          expect(fixture.apiRequests).toEqual([])
          expect(fixture.screenRequests.every((request) => request.credentials === 'omit')).toBe(
            true,
          )
        }),
      )
    },
  )

  it('rejects a different request realm before any document read', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          realm: 'other-realm',
        })
        yield* TestHost.settle
        expect(fixture.pageRequests).toEqual([])
        expect(fixture.writes).toEqual([])
        expect(fixture.apiRequests).toEqual([])
      }),
    )
  })

  it('rejects draft neighbour screens without changing the current principal or fetching recursively', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])
    fixture.screens.set('a', [
      Response.json({
        ...screen('a'),
        post: { ...screen('a').post, draft: true },
      }),
    ])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const root = yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
        yield* TestHost.settle

        const entry = root.entry(PublicReaderScreen, {
          slug: 'a',
          origin: fixture.props.url.origin,
          realm: fixture.props.realm,
        })

        expect(entry).toBeDefined()

        if (!entry) throw new Error('Missing neighbour query entry')

        expect(Option.getOrUndefined(AsyncResult.error(entry.stored))?._tag).toBe(
          'PublicReaderScreenError',
        )
        expect(root.model()?.identity).toEqual(fixture.props.identity)
        expect(readerState(root).props.screen?.post.slug).toBe('b')
        expect(fixture.pageRequests).toEqual(['/tweet/b'])
        expect(fixture.screenRequests.map((request) => request.slug).toSorted()).toEqual(['a', 'c'])
        expect(fixture.writes).toEqual([])
        expect(fixture.apiRequests).toEqual([])
      }),
    )
  })

  it.each([
    ['unknown principal', { principalKnown: false }],
    ['failed page', { failure: 'Unavailable' }],
    [
      'draft post',
      {
        tweet: {
          ...screen('b'),
          post: { ...screen('b').post, draft: true },
        },
      },
    ],
    ['foreign canonical origin', { url: 'https://foreign.example/tweet/b' }],
  ])('does not prefetch from %s documents', async (_name, patch) => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [
      Response.json({ ...readerDocument('/tweet/b'), neighbours, ...patch }),
    ])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
        yield* TestHost.settle
        expect(fixture.pageRequests.every((path) => path === '/tweet/b')).toBe(true)
        expect(fixture.screenRequests).toEqual([])
        expect(fixture.apiRequests).toEqual([])
        expect(fixture.writes).toEqual([])
      }),
    )
  })

  it('deduplicates neighbours and rejects self, reserved and non-slug targets', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const document = readerDocument('/tweet/b')

    const variants = [
      { older: 'c', newer: 'c' },
      { older: 'b', newer: 'latest' },
      { older: '//foreign.example', newer: '../private' },
    ]

    for (const targets of variants) {
      fixture.pages.set('/tweet/b', [
        Response.json({ ...document, neighbours: { ...neighbours, ...targets } }),
      ])
      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
          yield* TestHost.settle
        }),
      )
    }

    expect(fixture.pageRequests).toEqual(['/tweet/b', '/tweet/b', '/tweet/b'])
    expect(fixture.screenRequests.map((request) => request.slug)).toEqual(['c'])
    expect(fixture.writes).toEqual([])
    expect(fixture.apiRequests).toEqual([])
  })

  it.each(['departure', 'authentication'])(
    'ignores late neighbour reads after %s',
    async (transition) => {
      const fixture = makeReaderLifetimeFixture('/tweet/b')
      const late = Promise.withResolvers<Response>()
      fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])
      fixture.screens.set('a', [late.promise])
      fixture.screens.set('c', [late.promise])

      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          const router = yield* Router.Router
          const root = yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
          yield* pumpReaderUntil(
            () => fixture.screenSignals.has('a') && fixture.screenSignals.has('c'),
          )

          if (transition === 'departure') {
            yield* router.navigate('/about')
            yield* pumpReaderUntil(
              () => readerState(root).props.active === false && !root.model()?.pending,
            )
          } else {
            root.send(RoutedApplicationMessage.ChangedAuthentication())
            yield* pumpReaderUntil(
              () => root.model()?.identity.epoch === 1 && !root.model()?.pending,
            )
          }

          late.resolve(Response.json(screen('a')))
          yield* TestHost.settle
          expect(readerState(root).model.current).toBeNull()
          expect(fixture.writes).toEqual([])
          expect(fixture.apiRequests).toEqual([])
        }),
      )
    },
  )

  it('revalidates a prefetched neighbour in the fresh navigation epoch before committing it', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [Response.json({ ...readerDocument('/tweet/b'), neighbours })])
    fixture.pages.set('/tweet/a', [readerResponse('/tweet/a', 404)])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router
        const root = yield* TestHost.mount(RoutedApplicationUnprovided, fixture.props)
        yield* TestHost.settle
        expect(fixture.screenRequests.some((request) => request.slug === 'a')).toBe(true)
        expect(fixture.pageRequests.filter((path) => path === '/tweet/a')).toHaveLength(0)
        expect(activateRenderedReader(root, '/tweet/b')).toBe(true)
        yield* TestHost.settle
        yield* router.navigate('/tweet/a')
        yield* TestHost.settle
        expect(root.model()?.identity.epoch).toBe(1)
        expect(fixture.pageRequests.filter((path) => path === '/tweet/a')).toHaveLength(1)
        expect(activateRenderedReader(root, '/tweet/a')).toBe(false)
        expect(fixture.storage.get('anonymous')).toBe('b')
        expect(fixture.apiRequests.filter((path) => path.endsWith('/seen'))).toEqual([
          'POST /api/content/posts/micro/b/seen',
        ])
      }),
    )
  })
})
