import { Router } from '@effect/ui'
import { HtmlLocator } from '@effect/ui/html/testing'
import { Locator, TestHost } from '@effect/ui/testing'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { makeStaticSiteMetadata } from '@gbfm/site-metadata'
import { Deferred, Effect, Layer, Predicate, Schema } from 'effect'
import { HttpClient } from 'effect/http'
import { expect, it } from 'vitest'

import type { Principal } from '../domain/principal'
import { publicMix, publicPage } from '../features/content/fixtures'
import { nativePlayerServerLayer } from '../features/player/provider'
import { LoadMembership, SaveMembership } from '../features/public-actions/commands'
import { MembershipMessage } from '../features/public-actions/domain'
import { PerformSpotify, ReadSpotifyStatus } from '../features/spotify/commands'
import { SpotifyProviderMessage } from '../features/spotify/domain'
import { GetPage, PageQueryError } from './page-query'
import { AppRoute } from './route'
import {
  AppBootstrap,
  FollowPageLocation,
  InvalidatePages,
  ReadRouteLocation,
  ReportNavigation,
  RoutedApplicationMessage,
  RoutedApplicationNoDeps,
} from './routed-application'

const parsed = Schema.decodeUnknownSync(RichContentDocument)(
  parseRichContent(
    'Intro.\n\n## London\n\n### First record\n\nA thought.\n\n### Second record\n\nAnother thought.',
  ).document,
)

const spotlightItem = {
  ...publicMix,
  richContent: RichContentDocument.make({ ...parsed, layout: 'spotlight' }),
}

const admin: Principal = {
  id: 'principal-admin',
  name: 'Fixture Admin',
  username: 'fixture-admin',
  image: '/fav.png',
  role: 'admin',
}

const member: Principal = { ...admin, id: 'principal-member', role: null }

const article = '/editorial/night-mix'

const collectionsLink = HtmlLocator.role('link', { name: 'Collections' })

const accountMenu = Locator.attr('aria-label', 'Account menu')

const avatar = Locator.attr('src', '/fav.png')

const mountApplication = (props: AppBootstrap) =>
  TestHost.mount(RoutedApplicationNoDeps, props, {
    frames: (root) =>
      `${root.all(collectionsLink).length > 0 ? 'collections' : '-'}:${root.query(accountMenu) ? 'account' : '-'}`,
  })

type MountedRoot = Effect.Success<ReturnType<typeof mountApplication>>

type SettleFailure = Effect.Error<typeof TestHost.settle>

interface Harness {
  readonly requests: ReadonlyArray<string>
  readonly navigate: (path: string) => Effect.Effect<void, SettleFailure>
  readonly settle: Effect.Effect<void, SettleFailure>
  readonly root: MountedRoot
}

type Served =
  | {
      readonly principal: Principal | null
      readonly status?: 200 | 401
      readonly delayed: boolean
    }
  | { readonly failure: PageQueryError['reason'] }

const servedFor =
  (principal: Principal | null) =>
  (index: number): Served => ({ principal, delayed: index > 0 })

const withApplication = (
  options: {
    readonly path: string
    readonly principal: Principal | null
    readonly realm?: string
    readonly serve?: (index: number) => Served
  },
  body: (harness: Harness) => Effect.Effect<void, SettleFailure>,
) => {
  const serve = options.serve ?? servedFor(options.principal)

  const descriptors = new Map(
    ['window', 'localStorage', 'cancelAnimationFrame'].map((key) => [
      key,
      Object.getOwnPropertyDescriptor(globalThis, key),
    ]),
  )

  const stored = new Map<string, string>()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { configurable: true, value: () => {} })
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    },
  })

  const props = AppBootstrap.make({
    url: new URL(options.path, 'https://goosebumps.fm'),
    metadata: makeStaticSiteMetadata('Night Mix', 'Fixture', options.path),
    identity: { principalId: options.principal?.id ?? null, known: true, epoch: 3 },
    realm: options.realm ?? 'reader-shell-retention',
  })

  const requests: Array<string> = []

  const program = Effect.gen(function* () {
    const gate = yield* Deferred.make<void>()
    const router = Router.memory({ routes: AppRoute, url: options.path })

    const layers = Layer.mergeAll(
      TestHost.layer(),
      nativePlayerServerLayer,
      GetPage.toLayer((args) =>
        Effect.gen(function* () {
          const served = serve(requests.length)
          requests.push(args.path)

          if ('failure' in served)
            return yield* new PageQueryError({
              reason: served.failure,
              status: 0,
              requestId: null,
              location: null,
            })

          if (served.delayed) yield* Deferred.await(gate)
          const items = args.path.startsWith(article) ? [spotlightItem] : [publicMix]

          return {
            ...publicPage(args.path, items),
            status: served.status ?? 200,
            principal: served.principal,
          }
        }),
      ),
      LoadMembership.toLayer((args) =>
        Effect.succeed(
          MembershipMessage.SucceededLoadMembership({ ...args, active: false, revision: 0 }),
        ),
      ),
      SaveMembership.toLayer(() => Effect.die(new Error('Unexpected membership mutation'))),
      ReadSpotifyStatus.toLayer(() => Effect.succeed({ connected: false, name: '' })),
      PerformSpotify.toLayer(({ identity, requestId, revision }) =>
        Effect.succeed(
          SpotifyProviderMessage.CompletedOperation({
            identity,
            requestId,
            revision,
            status: null,
            notice: '',
          }),
        ),
      ),
      Layer.mergeAll(FollowPageLocation.layer, ReadRouteLocation.layer, InvalidatePages.layer).pipe(
        Layer.provideMerge(router),
      ),
      ReportNavigation.toLayer(() => Effect.void),
      Layer.succeed(
        HttpClient.HttpClient,
        HttpClient.make(() => Effect.die(new Error('Unexpected external HTTP request'))),
      ),
    )

    const context = yield* Layer.build(layers)

    yield* Effect.gen(function* () {
      const memory = yield* Router.Router
      const root = yield* mountApplication(props)
      yield* TestHost.settle

      yield* body({
        requests,
        root,
        settle: TestHost.settle.pipe(Effect.provide(context)),
        navigate: (path) =>
          Effect.gen(function* () {
            yield* memory.navigate(path, { replace: true })
            yield* TestHost.settle
          }).pipe(Effect.provide(context)),
      })
      yield* Deferred.succeed(gate, undefined)
    }).pipe(Effect.provide(context))
  })

  return Effect.runPromise(Effect.scoped(program)).finally(() => {
    for (const [key, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  })
}

const controls = (root: Harness['root']) => root.query(Locator.attr('aria-label', 'Previous entry'))

for (const principal of [null, member, admin]) {
  const who = principal === null ? 'anonymous' : `${principal.role ?? 'member'} principal`

  it(`moves between spotlight entries for a ${who} without reloading the page or dropping the reader shell`, () =>
    withApplication({ path: `${article}?at=1.2`, principal }, ({ requests, navigate, root }) =>
      Effect.gen(function* () {
        const before = controls(root)
        expect(before).toBeDefined()
        expect(root.text()).toContain('Second record')

        yield* navigate(`${article}?at=1.1`)

        expect(requests).toEqual([`${article}?at=1.2`])
        expect(controls(root)).toBe(before)
        expect(root.query(Locator.attr('aria-label', 'Loading page'))).toBeUndefined()
        expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeUndefined()
        expect(root.get(Locator.attr('aria-label', 'Next entry'))).toBeDefined()

        yield* navigate(article)

        expect(requests).toEqual([`${article}?at=1.2`])
        expect(controls(root)).toBe(before)
      }),
    ))
}

it('keeps the verified admin shell while a different page loads under a delayed seam', () =>
  withApplication({ path: `${article}?at=1.1`, principal: admin }, ({ requests, navigate, root }) =>
    Effect.gen(function* () {
      expect(root.all(HtmlLocator.role('link', { name: 'Collections' })).length).toBeGreaterThan(0)
      expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeDefined()
      expect(root.all(avatar).length).toBeGreaterThan(0)

      yield* navigate('/editorial')

      expect(requests).toEqual([`${article}?at=1.1`, '/editorial'])
      expect(root.all(Locator.attr('aria-label', 'Loading page')).length).toBeGreaterThan(0)
      expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeUndefined()
      expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeDefined()
      expect(root.all(avatar).length).toBeGreaterThan(0)
      expect(root.all(HtmlLocator.role('link', { name: 'Collections' })).length).toBeGreaterThan(0)
    }),
  ))

it('keeps a verified anonymous visitor signed out while a different page loads', () =>
  withApplication({ path: `${article}?at=1.1`, principal: null }, ({ navigate, root }) =>
    Effect.gen(function* () {
      yield* navigate('/editorial')

      expect(root.all(Locator.attr('aria-label', 'Loading page')).length).toBeGreaterThan(0)
      expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeUndefined()
      expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeUndefined()
      expect(root.all(HtmlLocator.role('link', { name: 'Collections' }))).toHaveLength(0)
    }),
  ))

it('does not grant Collections to a non-admin principal while a page loads', () =>
  withApplication({ path: `${article}?at=1.1`, principal: member }, ({ navigate, root }) =>
    Effect.gen(function* () {
      yield* navigate('/editorial')

      expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeDefined()
      expect(root.all(HtmlLocator.role('link', { name: 'Collections' }))).toHaveLength(0)
    }),
  ))

const signedOutShell = (root: MountedRoot) => {
  expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeUndefined()
  expect(root.all(avatar)).toHaveLength(0)
  expect(root.all(HtmlLocator.role('link', { name: 'Collections' }))).toHaveLength(0)
  expect(root.frames()).not.toContain('collections:-')
}

const serveSequence =
  (sequence: ReadonlyArray<Served>) =>
  (index: number): Served =>
    sequence[index] ?? { principal: null, delayed: true }

it.each([null, admin])(
  'suspends search when authentication changes during an editorial detail load for %s',
  (principal) =>
    withApplication({ path: '/editorial', principal }, ({ navigate, settle, root }) =>
      Effect.gen(function* () {
        yield* navigate(article)
        root.send(RoutedApplicationMessage.RequestedSearchNavigation())
        yield* settle
        const input = root.get(Locator.attr('aria-label', 'Search query'))

        if (!Predicate.isTagged(input, 'Element')) throw new Error('Missing search input')
        expect(input.attrs.disabled).toBeUndefined()
        root.send(RoutedApplicationMessage.ChangedAuthentication())
        yield* settle
        root.send(RoutedApplicationMessage.RequestedSearchNavigation())
        yield* settle
        const suspended = root.get(Locator.attr('aria-label', 'Search query'))

        if (!Predicate.isTagged(suspended, 'Element')) throw new Error('Missing search input')
        expect(suspended.attrs.disabled).toBeDefined()
        expect(root.text()).toContain('Checking account…')
      }),
    ),
)

it('clears the retained admin shell and advances the epoch on an explicit authentication change during a pending load', () =>
  withApplication({ path: `${article}?at=1.1`, principal: admin }, ({ navigate, settle, root }) =>
    Effect.gen(function* () {
      yield* navigate('/editorial')
      expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeDefined()
      const epoch = root.model()?.identity.epoch ?? 0

      root.send(RoutedApplicationMessage.ChangedAuthentication())
      yield* settle

      signedOutShell(root)
      expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeDefined()
      expect(root.model()).toMatchObject({
        shellPrincipal: null,
        shellPrincipalKnown: false,
        spotlightDocumentPath: null,
        identity: { principalId: null, known: false, epoch: epoch + 1 },
      })
    }),
  ))

it('drops the retained admin shell when a pending page reports revoked credentials', () =>
  withApplication(
    {
      path: `${article}?at=1.1`,
      principal: admin,
      serve: serveSequence([
        { principal: admin, delayed: false },
        { principal: null, status: 401, delayed: false },
      ]),
    },
    ({ requests, navigate, root }) =>
      Effect.gen(function* () {
        yield* navigate('/editorial')

        expect(requests.length).toBeGreaterThanOrEqual(3)
        signedOutShell(root)
        expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeDefined()
        expect(root.model()).toMatchObject({ shellPrincipal: null, shellPrincipalKnown: false })
      }),
  ))

it('drops the retained admin shell when a pending page fails its identity check', () =>
  withApplication(
    {
      path: `${article}?at=1.1`,
      principal: admin,
      serve: serveSequence([{ principal: admin, delayed: false }, { failure: 'identity' }]),
    },
    ({ navigate, root }) =>
      Effect.gen(function* () {
        yield* navigate('/editorial')

        signedOutShell(root)
        expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeDefined()
        expect(root.model()).toMatchObject({ shellPrincipal: null, shellPrincipalKnown: false })
      }),
  ))

it('retains only the newly verified member after an account switch, without the previous admin role', () =>
  withApplication(
    {
      path: `${article}?at=1.1`,
      principal: admin,
      serve: serveSequence([
        { principal: admin, delayed: false },
        { principal: member, delayed: false },
      ]),
    },
    ({ navigate, root }) =>
      Effect.gen(function* () {
        expect(root.all(HtmlLocator.role('link', { name: 'Collections' })).length).toBeGreaterThan(
          0,
        )

        yield* navigate('/editorial')
        expect(root.all(HtmlLocator.role('link', { name: 'Collections' }))).toHaveLength(0)

        yield* navigate(article)
        expect(root.all(Locator.attr('aria-label', 'Loading page')).length).toBeGreaterThan(0)
        expect(root.query(Locator.attr('aria-label', 'Account menu'))).toBeDefined()
        expect(root.all(HtmlLocator.role('link', { name: 'Collections' }))).toHaveLength(0)
        expect(root.model()?.shellPrincipal).toEqual(member)
      }),
  ))

it('shows a signed-out shell after the server reports sign-out, not the previous admin', () =>
  withApplication(
    {
      path: `${article}?at=1.1`,
      principal: admin,
      serve: serveSequence([
        { principal: admin, delayed: false },
        { principal: null, delayed: false },
      ]),
    },
    ({ navigate, root }) =>
      Effect.gen(function* () {
        yield* navigate('/editorial')
        yield* navigate(article)

        signedOutShell(root)
        expect(root.all(Locator.text('Log in')).length).toBeGreaterThan(0)
        expect(root.model()).toMatchObject({ shellPrincipal: null, shellPrincipalKnown: true })
      }),
  ))

it('starts a new realm without any shell snapshot until its own page verifies', () =>
  withApplication(
    {
      path: `${article}?at=1.1`,
      principal: admin,
      realm: 'reader-shell-retention-second-realm',
      serve: () => ({ principal: admin, delayed: true }),
    },
    ({ root }) =>
      Effect.sync(() => {
        signedOutShell(root)
        expect(root.query(Locator.attr('aria-label', 'Checking account'))).toBeDefined()
        expect(root.model()).toMatchObject({ shellPrincipal: null, shellPrincipalKnown: false })
      }),
  ))
