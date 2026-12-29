import { expect, test } from 'vitest'

import { redirectSystemPath } from '@/app/+native-intent'

import {
  loginContinuation,
  loginDestination,
  loginReturnsToCaller,
  signInFor,
  type LoginIntent,
} from './loginIntent'

test('sign-in resumes only known navigation contexts, never arbitrary destinations or mutations', () => {
  const intents: ReadonlyArray<readonly [LoginIntent, unknown]> = [
    [
      { kind: 'mix-save', slug: 'a-mix' },
      { pathname: '/mix/[slug]', params: { slug: 'a-mix' } },
    ],
    [
      { kind: 'show-follow', slug: 'a-show' },
      { pathname: '/show/[slug]', params: { slug: 'a-show' } },
    ],
    [{ kind: 'player-save' }, '/now-playing'],
    [{ kind: 'share-pile' }, '/expo-sharing'],
    [{ kind: 'share-reminder' }, '/expo-sharing'],
    [{ kind: 'drafts' }, '/writing'],
    [{ kind: 'compose' }, '/compose'],
  ]

  for (const [intent, destination] of intents) {
    const route = signInFor(intent)
    expect(route.pathname).toBe('/sign-in')
    expect(loginDestination(route.params)?.href).toEqual(destination)
  }

  expect(loginDestination({ reply: 'a-thread' })).toEqual({
    href: { pathname: '/compose', params: { reply: 'a-thread' } },
    notice: null,
  })

  for (const params of [
    { intent: 'https://evil.test' },
    { intent: ['mix-save'], slug: 'a-mix' },
    { intent: 'mix-save', slug: ['a-mix'] },
    { intent: 'show-follow', slug: '../account' },
    { intent: 'mix-save', slug: 'a?token=secret' },
    { reply: 'https://evil.test' },
  ])
    expect(loginDestination(params)).toBeNull()
})

test('create-account returns a parsed sign-in continuation without arbitrary params', () => {
  const intentRoute = signInFor({ kind: 'mix-save', slug: 'a-mix' })
  const continuation = loginContinuation(intentRoute.params)

  expect(continuation).toEqual({ intent: 'mix-save', slug: 'a-mix' })
  expect(loginDestination(continuation ?? {})?.href).toEqual({
    pathname: '/mix/[slug]',
    params: { slug: 'a-mix' },
  })

  const extras = { reply: 'a-thread', token: 'secret', next: 'https://evil.test' } as const
  expect(loginContinuation(extras)).toEqual({ reply: 'a-thread' })
  expect(loginContinuation({ intent: 'show-follow', slug: 'a-show' })).toEqual({
    intent: 'show-follow',
    slug: 'a-show',
  })
  expect(loginContinuation({ intent: 'drafts' })).toEqual({ intent: 'drafts' })
  expect(loginContinuation({})).toBeNull()

  for (const params of [
    { intent: 'https://evil.test' },
    { intent: ['mix-save'], slug: 'a-mix' },
    { intent: 'mix-save', slug: ['a-mix'] },
    { intent: 'show-follow', slug: '../account' },
    { reply: 'https://evil.test' },
  ])
    expect(loginContinuation(params)).toBeNull()
})

test('mix-save and show-follow resume the existing tab caller and fall back without one', () => {
  const mixCaller = {
    index: 1,
    routes: [
      {
        name: '(tabs)',
        state: {
          index: 0,
          routes: [
            {
              name: '(home)',
              state: {
                index: 1,
                routes: [{ name: 'index' }, { name: 'mix/[slug]', params: { slug: 'a-mix' } }],
              },
            },
          ],
        },
      },
      { name: 'sign-in' },
    ],
  }

  expect(loginReturnsToCaller({ intent: 'mix-save', slug: 'a-mix' }, mixCaller)).toBe(true)
  expect(
    loginReturnsToCaller({ intent: 'mix-save', slug: 'a-mix', reply: 'a-thread' }, mixCaller),
  ).toBe(false)
  expect(loginReturnsToCaller({ intent: 'mix-save', slug: 'other-mix' }, mixCaller)).toBe(false)
  expect(loginReturnsToCaller({ intent: 'show-follow', slug: 'a-mix' }, mixCaller)).toBe(false)
  expect(loginReturnsToCaller({ intent: 'player-save' }, mixCaller)).toBe(false)

  const showCaller = {
    index: 1,
    routes: [
      {
        name: '(tabs)',
        state: {
          index: 1,
          routes: [
            {
              name: '(home)',
              state: {
                index: 1,
                routes: [{ name: 'index' }, { name: 'mix/[slug]', params: { slug: 'a-mix' } }],
              },
            },
            {
              name: '(library)',
              state: {
                index: 1,
                routes: [
                  { name: 'library' },
                  { name: 'show/[slug]', params: { slug: 'a-show', title: 'A Show' } },
                ],
              },
            },
          ],
        },
      },
      { name: 'sign-in' },
    ],
  }

  expect(loginReturnsToCaller({ intent: 'show-follow', slug: 'a-show' }, showCaller)).toBe(true)
  expect(loginReturnsToCaller({ intent: 'show-follow', slug: 'a-mix' }, showCaller)).toBe(false)
  expect(loginReturnsToCaller({ intent: 'mix-save', slug: 'a-mix' }, showCaller)).toBe(false)

  const anchoredTabs = {
    index: 1,
    routes: [
      {
        name: '(tabs)',
        state: {
          index: 0,
          routes: [
            {
              name: '(home)',
              state: {
                index: 0,
                routes: [{ name: 'index' }],
              },
            },
          ],
        },
      },
      { name: 'sign-in' },
    ],
  }

  expect(loginReturnsToCaller({ intent: 'mix-save', slug: 'a-mix' }, anchoredTabs)).toBe(false)
  expect(loginReturnsToCaller({ intent: 'mix-save', slug: 'a-mix' }, null)).toBe(false)
  expect(
    loginReturnsToCaller(
      { intent: 'mix-save', slug: 'a-mix' },
      { index: 0, routes: [{ name: 'sign-in' }] },
    ),
  ).toBe(false)
  expect(
    loginReturnsToCaller(
      { intent: 'mix-save', slug: 'a-mix' },
      { index: 1, routes: [{ name: '(tabs)' }, { name: 'create-account' }] },
    ),
  ).toBe(false)
})

test('delivered website content paths map to native routes without claiming universal-link association', () => {
  if (!redirectSystemPath) throw new Error('Native path mapping not installed')

  for (const initial of [true, false]) {
    expect(
      redirectSystemPath({ path: 'https://goosebumps.fm/mixes/a-mix?tracking=discarded', initial }),
    ).toBe('/mix/a-mix')
    expect(redirectSystemPath({ path: 'https://www.goosebumps.fm/shows/a-show', initial })).toBe(
      '/show/a-show',
    )
    expect(redirectSystemPath({ path: '/tweets/a-tweet', initial })).toBe('/tweet/a-tweet')
    expect(
      redirectSystemPath({
        path: 'https://goosebumps.fm/profile/a-dj?tracking=discarded',
        initial,
      }),
    ).toBe('/dj/a-dj')
    expect(redirectSystemPath({ path: 'https://www.goosebumps.fm/profile/a-dj', initial })).toBe(
      '/dj/a-dj',
    )
    expect(redirectSystemPath({ path: '/profile/a-dj', initial })).toBe('/dj/a-dj')

    for (const path of [
      'gbfm://mix/a-mix',
      'gbfm://expo-sharing',
      'https://evil.test/mixes/a-mix',
      '/mixes/%2faccount',
      '/mixes/%ZZ',
      'gbfm://profile/a-dj',
      'https://evil.test/profile/a-dj',
      '/profile/%2faccount',
      '/profile/%ZZ',
      '/profile/a%20dj',
    ]) {
      expect(redirectSystemPath({ path, initial })).toBe(path)
    }
  }
})
