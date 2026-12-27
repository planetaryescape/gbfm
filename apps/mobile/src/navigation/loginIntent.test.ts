import { expect, test } from 'vitest'

import { redirectSystemPath } from '@/app/+native-intent'

import { loginDestination, signInFor, type LoginIntent } from './loginIntent'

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

    for (const path of [
      'gbfm://mix/a-mix',
      'gbfm://expo-sharing',
      'https://evil.test/mixes/a-mix',
      '/mixes/%2faccount',
      '/mixes/%ZZ',
    ]) {
      expect(redirectSystemPath({ path, initial })).toBe(path)
    }
  }
})
