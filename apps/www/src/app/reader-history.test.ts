import { Router } from '@effect/ui'
import { HtmlServer } from '@effect/ui/html'
import { Locator, TestHost } from '@effect/ui/testing'
import { Effect, Layer } from 'effect'
import { HttpClient } from 'effect/http'
import { TestClock } from 'effect/testing'
import { describe, expect, it } from 'vitest'

import { nativePlayerServerLayer } from '../features/player/provider'
import { neighbours, screen } from '../features/reader/fixtures.test-support'
import { browserPageLayer } from './page-query'
import { readerHistoryEntry, rememberReader } from './reader-history'
import { AppRoute } from './route'
import {
  RoutedApplication,
  RoutedApplicationMessage,
  RoutedApplicationUnprovided,
} from './routed-application'
import {
  makeReaderLifetimeFixture,
  pumpReaderUntil,
  readerDocument,
  readerResponse,
  runReaderLifetime,
} from './routed-reader-lifetime.test-support'

const principal = { id: 'owner-a', name: 'Owner A', username: 'owner-a', role: null }

const identity = { principalId: principal.id, known: true, epoch: 0 }

const document = (slug: string, title = `Tweet ${slug}`) => ({
  ...readerDocument(`/tweet/${slug}`),
  principal,
  neighbours,
  tweet: { ...screen(slug), post: { ...screen(slug).post, title } },
})

describe('public reader history', () => {
  it('seeds the initial rendered tweet into the root SSR state', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    fixture.pages.set('/tweet/b', [Response.json(document('b'))])

    const rendered = await runReaderLifetime(
      {
        layer: Layer.mergeAll(
          browserPageLayer(fixture.props.url, fixture.props.realm, async () =>
            Response.json(document('b')),
          ),
          Router.static({ routes: AppRoute, url: '/tweet/b' }),
          nativePlayerServerLayer,
          Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make(() => Effect.die('Unexpected API request')),
          ),
        ),
      },
      HtmlServer.renderToHtml(
        RoutedApplication,
        { ...fixture.props, identity },
        { budget: '5 seconds' },
      ),
    )

    const state = HtmlServer.serializeState(rendered.state)
    expect(state).toContain('readerHistory')
    expect(state).toContain('"slug":"b"')
  })

  it('bounds history and strips replies and personalized page fields', () => {
    let entries: ReturnType<typeof rememberReader> = []

    for (let index = 0; index < 14; index++) {
      const slug = String(index)

      const page = {
        ...document(slug),
        tweet: { ...screen(slug), replies: [screen('reply').post] },
      }

      const entry = readerHistoryEntry(page, new URL(page.url))

      expect(entry).not.toBeNull()

      if (!entry) throw new Error('Missing public screen')
      entries = rememberReader(entries, entry)
    }

    expect(entries).toHaveLength(12)
    expect(entries.map((entry) => entry.slug)).toEqual([
      '13',
      '12',
      '11',
      '10',
      '9',
      '8',
      '7',
      '6',
      '5',
      '4',
      '3',
      '2',
    ])
    expect(entries[0]?.screen.replies).toEqual([])
    expect(entries[0]).not.toHaveProperty('principal')
    expect(entries[0]).not.toHaveProperty('unreadCount')
  })

  it('does not retain drafts, failed documents, or unknown principals', () => {
    const page = document('b')
    const url = new URL(page.url)

    expect(readerHistoryEntry({ ...page, principalKnown: false }, url)).toBeNull()
    expect(readerHistoryEntry({ ...page, failure: 'Unavailable' }, url)).toBeNull()
    expect(
      readerHistoryEntry(
        { ...page, tweet: { ...page.tweet, post: { ...page.tweet.post, draft: true } } },
        url,
      ),
    ).toBeNull()
    expect(readerHistoryEntry({ ...page, url: 'https://other.example/tweet/b' }, url)).toBeNull()
  })

  it('shows the initial page and both chronological links on return while prefetch and revalidation wait', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const blockedPrefetch = Promise.withResolvers<Response>()
    const revalidation = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [Response.json(document('b')), revalidation.promise])
    fixture.pages.set('/tweet/a', [Response.json(document('a'))])
    fixture.screens.set('a', [Promise.withResolvers<Response>().promise])
    fixture.screens.set('b', [blockedPrefetch.promise])

    await runReaderLifetime(
      { layer: Layer.merge(fixture.layer, TestClock.layer()) },
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity,
        })

        yield* pumpReaderUntil(
          () => root.model()?.readerHistory.some((entry) => entry.slug === 'b') === true,
        )
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(
          () => !root.model()?.pending && root.model()?.readerPath === '/tweet/a',
        )
        yield* TestClock.adjust('31 seconds')
        yield* router.back
        yield* pumpReaderUntil(
          () => root.query(Locator.attr('data-reader-preview', 'b')) !== undefined,
        )
        expect(root.model()?.pending).toBe(true)
        expect(root.query(Locator.attr('href', '/tweet/a'))).toBeDefined()
        expect(root.query(Locator.attr('href', '/tweet/c'))).toBeDefined()
        expect(fixture.pageRequests.filter((path) => path === '/tweet/b')).toHaveLength(2)
        expect(fixture.writes).toEqual([])
        revalidation.resolve(Response.json(document('b', 'Updated')))
        yield* TestHost.settle
        expect(
          root.model()?.readerHistory.find((entry) => entry.slug === 'b')?.screen.post.title,
        ).toBe('Updated')
        blockedPrefetch.resolve(Response.json(screen('b')))
      }),
    )
  })

  it('keeps a superseded late response from changing the current cached target', async () => {
    const fixture = makeReaderLifetimeFixture('/tweet/b')
    const late = Promise.withResolvers<Response>()
    const back = Promise.withResolvers<Response>()
    fixture.pages.set('/tweet/b', [Response.json(document('b')), back.promise])
    fixture.pages.set('/tweet/a', [late.promise])
    fixture.screens.set('a', [Promise.withResolvers<Response>().promise])

    await runReaderLifetime(
      fixture,
      Effect.gen(function* () {
        const router = yield* Router.Router

        const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
          ...fixture.props,
          identity,
        })

        yield* pumpReaderUntil(
          () => root.model()?.readerHistory.some((entry) => entry.slug === 'b') === true,
        )
        yield* router.navigate('/tweet/a')
        yield* pumpReaderUntil(() => fixture.pageRequests.includes('/tweet/a'))
        yield* router.navigate('/tweet/b')
        yield* pumpReaderUntil(
          () => root.query(Locator.attr('data-reader-preview', 'b')) !== undefined,
        )
        late.resolve(Response.json(document('a', 'Late')))
        yield* TestHost.settle
        expect(root.query(Locator.attr('data-reader-preview', 'b'))).toBeDefined()
        expect(root.model()?.readerHistory.some((entry) => entry.slug === 'a')).toBe(false)
        back.resolve(Response.json(document('b')))
        yield* TestHost.settle
      }),
    )
  })

  it.each([403, 404])(
    'evicts a cached tweet after a %s and clears history on authentication change',
    async (status) => {
      const fixture = makeReaderLifetimeFixture('/tweet/b')
      const pending = Promise.withResolvers<Response>()
      fixture.pages.set('/tweet/b', [
        Response.json(document('b')),
        Response.json({ ...readerDocument('/tweet/b', status), principal }, { status }),
        pending.promise,
      ])
      fixture.pages.set('/tweet/a', [Response.json(document('a')), Response.json(document('a'))])
      fixture.screens.set('b', [Promise.withResolvers<Response>().promise])

      await runReaderLifetime(
        fixture,
        Effect.gen(function* () {
          const router = yield* Router.Router

          const root = yield* TestHost.mount(RoutedApplicationUnprovided, {
            ...fixture.props,
            identity,
          })

          yield* pumpReaderUntil(
            () => root.model()?.readerHistory.some((entry) => entry.slug === 'b') === true,
          )
          yield* router.navigate('/tweet/a')
          yield* pumpReaderUntil(
            () => !root.model()?.pending && root.model()?.readerPath === '/tweet/a',
          )
          yield* router.navigate('/tweet/b')
          yield* pumpReaderUntil(
            () =>
              !root.model()?.pending &&
              fixture.pageRequests.filter((path) => path === '/tweet/b').length === 2,
          )
          expect(root.model()?.readerHistory.some((entry) => entry.slug === 'b')).toBe(false)
          yield* router.navigate('/tweet/a')
          yield* pumpReaderUntil(
            () => !root.model()?.pending && root.model()?.readerPath === '/tweet/a',
          )
          yield* router.navigate('/tweet/b')
          yield* pumpReaderUntil(
            () => fixture.pageRequests.filter((path) => path === '/tweet/b').length === 3,
          )
          expect(root.query(Locator.attr('data-reader-preview', 'b'))).toBeUndefined()
          root.send(RoutedApplicationMessage.ChangedAuthentication())
          yield* pumpReaderUntil(() => root.model()?.readerHistory.length === 0)
          pending.resolve(readerResponse('/tweet/b'))
          yield* TestHost.settle
        }),
      )
    },
  )
})
