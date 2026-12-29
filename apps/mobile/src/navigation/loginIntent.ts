import { Match, Option, Schema } from 'effect'
import type { Href } from 'expo-router'

import { routes } from './routes'

export type LoginIntent =
  | { readonly kind: 'mix-save'; readonly slug: string }
  | { readonly kind: 'show-follow'; readonly slug: string }
  | { readonly kind: 'player-save' | 'share-pile' | 'share-reminder' | 'drafts' | 'compose' }

export const signInFor = (intent: LoginIntent) => {
  if ('slug' in intent)
    return {
      pathname: routes.signIn,
      params: { intent: intent.kind, slug: intent.slug },
    } satisfies Href

  return { pathname: routes.signIn, params: { intent: intent.kind } } satisfies Href
}

type RouterLoginParams = {
  readonly intent?: string | Array<string>
  readonly slug?: string | Array<string>
  readonly reply?: string | Array<string>
}

const continuationSlug = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(256),
  Schema.isPattern(/^[^\s/\\?#]+$/),
)

const loginIntents = [
  'mix-save',
  'show-follow',
  'player-save',
  'share-pile',
  'share-reminder',
  'drafts',
  'compose',
] as const

type LoginIntentKind = (typeof loginIntents)[number]

const loginParams = Schema.Struct({
  intent: Schema.optional(Schema.Literals(loginIntents)),
  slug: Schema.optional(continuationSlug),
  reply: Schema.optional(continuationSlug),
})

type LoginContinuation = {
  intent?: LoginIntentKind
  slug?: string
  reply?: string
}

const decodeLoginParams = (params: RouterLoginParams) =>
  Option.getOrNull(Schema.decodeUnknownOption(loginParams)(params))

export const loginContinuation = (params: RouterLoginParams): LoginContinuation | null => {
  const parsed = decodeLoginParams(params)

  if (!parsed) return null

  const { intent, reply, slug } = parsed

  if (intent === undefined && reply === undefined && slug === undefined) return null

  const continuation: LoginContinuation = {}

  if (intent !== undefined) continuation.intent = intent

  if (reply !== undefined) continuation.reply = reply

  if (slug !== undefined) continuation.slug = slug

  return continuation
}

type LoginNavigationRoute = {
  readonly name: string
  readonly params?: object | undefined
  readonly state?: LoginNavigationState | undefined
}

type LoginNavigationState = {
  readonly index?: number | undefined
  readonly routes: ReadonlyArray<LoginNavigationRoute>
}

const focusedLoginRoute = (state: LoginNavigationState): LoginNavigationRoute | null => {
  const index = state.index ?? state.routes.length - 1

  return state.routes[index] ?? null
}

const callerSlug = Schema.Struct({ slug: Schema.String })

/**
 * Mix and show screens live in each tab stack. A root sign-in modal can dismiss back to that
 * caller instead of rebuilding the route; deep links without a caller keep destination fallback.
 */
export const loginReturnsToCaller = (
  params: RouterLoginParams,
  navigationState: LoginNavigationState | null | undefined,
): boolean => {
  const parsed = decodeLoginParams(params)

  if (!parsed?.slug || parsed.reply || !navigationState) return false

  const routeName = Match.value(parsed.intent).pipe(
    Match.when('mix-save', () => 'mix/[slug]'),
    Match.when('show-follow', () => 'show/[slug]'),
    Match.whenOr(
      'player-save',
      'share-pile',
      'share-reminder',
      'drafts',
      'compose',
      undefined,
      () => null,
    ),
    Match.exhaustive,
  )

  if (!routeName) return false

  const activeIndex = navigationState.index ?? navigationState.routes.length - 1
  const active = navigationState.routes[activeIndex]

  if (!active || active.name !== 'sign-in' || activeIndex < 1) return false

  let route: LoginNavigationRoute | null = navigationState.routes[activeIndex - 1] ?? null

  while (route) {
    if (route.name === routeName) {
      const routeParams = Option.getOrNull(Schema.decodeUnknownOption(callerSlug)(route.params))

      return routeParams?.slug === parsed.slug
    }

    route = route.state ? focusedLoginRoute(route.state) : null
  }

  return false
}

/** Continuations navigate only. Membership writes and shared-content saves still need a tap. */
export const loginDestination = (
  params: RouterLoginParams,
): { readonly href: Href; readonly notice: string | null } | null => {
  const parsed = decodeLoginParams(params)

  if (!parsed) return null
  const { reply, slug } = parsed

  if (reply) return { href: { pathname: routes.compose, params: { reply } }, notice: null }

  return Match.value(parsed.intent).pipe(
    Match.withReturnType<{ readonly href: Href; readonly notice: string | null } | null>(),
    Match.when('mix-save', () =>
      slug
        ? { href: routes.mix(slug), notice: 'Choose Save to Library from the mix menu to finish.' }
        : null,
    ),
    Match.when('show-follow', () =>
      slug
        ? {
            href: { pathname: '/show/[slug]', params: { slug } },
            notice: 'Choose Follow on the show to finish.',
          }
        : null,
    ),
    Match.when('player-save', () => ({
      href: routes.player,
      notice: 'Choose Save to Library from the player menu to finish.',
    })),
    Match.when('share-pile', () => ({
      href: '/expo-sharing',
      notice: 'Your share is still waiting. Choose Add to To hear to continue.',
    })),
    Match.when('share-reminder', () => ({
      href: '/expo-sharing',
      notice: "Your share is still waiting. Choose Remind me when it's out to continue.",
    })),
    Match.when('drafts', () => ({ href: routes.writing, notice: null })),
    Match.when('compose', () => ({ href: routes.compose, notice: null })),
    Match.when(undefined, () => null),
    Match.exhaustive,
  )
}
