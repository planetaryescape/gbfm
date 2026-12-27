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

const loginParams = Schema.Struct({
  intent: Schema.optional(
    Schema.Literals([
      'mix-save',
      'show-follow',
      'player-save',
      'share-pile',
      'share-reminder',
      'drafts',
      'compose',
    ]),
  ),
  slug: Schema.optional(continuationSlug),
  reply: Schema.optional(continuationSlug),
})

/** Continuations navigate only. Membership writes and shared-content saves still need a tap. */
export const loginDestination = (
  params: RouterLoginParams,
): { readonly href: Href; readonly notice: string | null } | null => {
  const parsed = Option.getOrNull(Schema.decodeUnknownOption(loginParams)(params))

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
