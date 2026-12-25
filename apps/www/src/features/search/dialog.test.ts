import { Component } from '@effect/ui'
import { HtmlScene } from '@effect/ui/html/testing'
import { Locator, Story } from '@effect/ui/testing'
import { it, expect } from '@effect/vitest'
import { Effect } from 'effect'

import {
  CycleSearchTheme,
  NavigateSearch,
  SearchDialogEvents,
  SearchDialogNoDeps,
  SearchMessage,
  SignOutFromSearch,
} from './dialog'
import type { SearchQueryScope } from './scope'

export const scope = {
  realm: 'search-fixture',
  principalId: 'account-a',
  known: true,
  epoch: 0,
  origin: 'https://goosebumps.fm',
} satisfies SearchQueryScope

const searchProps = (open: boolean) => ({ open, queryScope: scope })

it('keyboard shortcuts request controlled search visibility without taking slash from editable controls', () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SearchDialogNoDeps, searchProps(false))
    s.fireDocument('keydown', { key: '/', editable: true }).expectIgnored()
    s.fireDocument('keydown', { key: 'k', ctrl: true, editable: true })
      .expectDefaultPrevented()
      .emitted(SearchDialogEvents.RequestedOpen())
    expect(s.defaultPrevented).toBe(true)
  }).pipe(Effect.scoped, Effect.runPromise))

it('closing and reopening controlled search changes query identity and clears the previous query', () =>
  Effect.gen(function* () {
    const s = yield* Story.make(SearchDialogNoDeps, searchProps(false))
    s.send(SearchMessage.RequestedOpenSearch())
      .emitted(SearchDialogEvents.RequestedOpen())
      .props(searchProps(true))
      .send(SearchMessage.UpdatedSearchQuery({ query: 'ambient' }))
      .loaded('results', { shows: [], audio: [], posts: [] })
      .send(SearchMessage.RequestedCloseSearch())
      .emitted(SearchDialogEvents.RequestedClose())
      .props(searchProps(false))
      .send(SearchMessage.RequestedOpenSearch())
      .emitted(SearchDialogEvents.RequestedOpen())
      .props(searchProps(true))
      .send(SearchMessage.SubmittedSearch())
      .expectNone()
    expect(s.model.query).toBe('')
    expect(s.model.generation).toBe(3)
  }).pipe(Effect.scoped, Effect.runPromise))

it('Enter navigates to the first routable result in show/audio/post order and requests closure', () =>
  Effect.gen(function* () {
    const s = yield* Story.make(SearchDialogNoDeps, searchProps(true))
    s.send(SearchMessage.UpdatedSearchQuery({ query: 'night' }))
      .loaded('results', {
        shows: [
          {
            id: 'show',
            slug: 'night radio',
            title: 'Night radio',
            type: 'show',
            thumbnailUrl: null,
            description: null,
          },
        ],
        audio: [],
        posts: [],
      })
      .send(SearchMessage.SubmittedSearch())
      .emitted(SearchDialogEvents.RequestedClose())
      .expectExact(NavigateSearch.make({ href: '/shows/night%20radio', origin: scope.origin }))
      .resolve(NavigateSearch, Component.noop)
    expect(s.model.query).toBe('')
  }).pipe(Effect.scoped, Effect.runPromise))

it('a new query cannot submit results from the previous query', () =>
  Effect.gen(function* () {
    const s = yield* Story.make(SearchDialogNoDeps, searchProps(true))
    s.send(SearchMessage.UpdatedSearchQuery({ query: 'first' }))
      .loaded('results', {
        shows: [
          {
            id: 'old',
            slug: 'old',
            title: 'Old',
            type: 'show',
            thumbnailUrl: null,
            description: null,
          },
        ],
        audio: [],
        posts: [],
      })
      .send(SearchMessage.UpdatedSearchQuery({ query: 'second' }))
      .keepPending('results')
      .send(SearchMessage.SubmittedSearch())
      .expectNone()
    expect(s.model.query).toBe('second')
    expect(s.queries.results._tag).toBe('Initial')
  }).pipe(Effect.scoped, Effect.runPromise))

it('an externally controlled close clears the query and invalidates in-flight results', () =>
  Effect.gen(function* () {
    const s = yield* Story.make(SearchDialogNoDeps, searchProps(true))
    s.send(SearchMessage.UpdatedSearchQuery({ query: 'pending' }))
      .keepPending('results')
      .props(searchProps(false))
      .subscription('ObserveClosedSearch', SearchMessage.ClosedSearchExternally())
      .expectNone()
    expect(s.model.query).toBe('')
    expect(s.model.generation).toBe(1)
  }).pipe(Effect.scoped, Effect.runPromise))

it('exposes auth status, login, account actions, keyboard navigation, and theme cycling', () =>
  Effect.gen(function* () {
    const anonymous = yield* HtmlScene.make(SearchDialogNoDeps, {
      open: true,
      queryScope: { ...scope, principalId: null },
      principal: null,
      currentPath: '/mixes/gb67',
    })

    expect(anonymous.query(Locator.text('Not signed in'))).toBeDefined()
    expect(anonymous.query(Locator.text('Log in'))).toBeDefined()
    expect(anonymous.query(Locator.text('Sign up'))).toBeDefined()

    const signedOutStory = yield* Story.make(SearchDialogNoDeps, {
      open: true,
      queryScope: { ...scope, principalId: null },
      principal: null,
      currentPath: '/mixes/gb67',
    })

    signedOutStory
      .send(SearchMessage.UpdatedSearchQuery({ query: 'login' }))
      .keepPending('results')
      .send(SearchMessage.SubmittedSearch())
      .emitted(SearchDialogEvents.RequestedClose())
      .expectExact(
        NavigateSearch.make({
          href: '/auth/sign-in?returnTo=%2Fmixes%2Fgb67',
          origin: scope.origin,
        }),
      )
      .resolve(NavigateSearch, Component.noop)

    const adminProps = {
      open: true,
      queryScope: scope,
      principal: {
        id: 'account-a',
        name: 'Guide',
        username: 'guide',
        image: null,
        role: 'admin',
      },
      currentPath: '/shows',
    }

    const authenticated = yield* HtmlScene.make(SearchDialogNoDeps, adminProps)
    expect(authenticated.query(Locator.text('Guide @guide'))).toBeDefined()
    expect(authenticated.query(Locator.text('admin'))).toBeDefined()
    expect(authenticated.query(Locator.text('Dashboard'))).toBeDefined()
    expect(authenticated.query(Locator.text('New post'))).toBeDefined()
    expect(authenticated.query(Locator.text('Collections'))).toBeDefined()
    expect(authenticated.query(Locator.text('Sign out'))).toBeDefined()

    const adminStory = yield* Story.make(SearchDialogNoDeps, adminProps)
    adminStory
      .send(SearchMessage.MovedHighlight({ key: 'ArrowDown' }))
      .send(SearchMessage.SubmittedSearch())
      .emitted(SearchDialogEvents.RequestedClose())
      .expectExact(NavigateSearch.make({ href: '/dashboard', origin: scope.origin }))
      .resolve(NavigateSearch, Component.noop)
      .send(SearchMessage.ClickedCommand({ id: 'pref:theme' }))
      .expectExact(CycleSearchTheme.make({}))
      .resolve(CycleSearchTheme, SearchMessage.LoadedSearchTheme({ theme: 'dark' }))
      .send(SearchMessage.ClickedCommand({ id: 'account:sign-out' }))
      .emitted(SearchDialogEvents.RequestedClose())
      .expectExact(SignOutFromSearch.make({ origin: scope.origin }))
      .resolve(SignOutFromSearch, Component.noop)

    expect(adminStory.model.theme).toBe('dark')
  }).pipe(Effect.scoped, Effect.runPromise))

it('Cmd/Ctrl+K toggles an open palette closed', () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SearchDialogNoDeps, searchProps(true))
    s.fireDocument('keydown', { key: 'k', meta: true, editable: true })
      .expectDefaultPrevented()
      .emitted(SearchDialogEvents.RequestedClose())
    expect(s.defaultPrevented).toBe(true)
  }).pipe(Effect.scoped, Effect.runPromise))
