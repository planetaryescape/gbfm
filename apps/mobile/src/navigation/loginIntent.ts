import type { Href } from 'expo-router'

import { routes } from './routes'

export type LoginIntent =
  | { readonly kind: 'mix-save'; readonly slug: string }
  | { readonly kind: 'show-follow'; readonly slug: string }
  | { readonly kind: 'player-save' | 'share-pile' | 'share-reminder' | 'drafts' | 'compose' }

export const signInFor = (intent: LoginIntent) =>
  ({
    pathname: routes.signIn,
    params: { intent: intent.kind, ...('slug' in intent ? { slug: intent.slug } : {}) },
  }) satisfies Href

const slugOf = (value: unknown) =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\s/\\?#]/.test(value)
    ? value
    : null

/** Continuations navigate only. Membership writes and shared-content saves still need a tap. */
export const loginDestination = (params: {
  readonly intent?: unknown
  readonly slug?: unknown
  readonly reply?: unknown
}): { readonly href: Href; readonly notice: string | null } | null => {
  const reply = slugOf(params.reply)
  if (reply) return { href: { pathname: routes.compose, params: { reply } }, notice: null }
  const slug = slugOf(params.slug)

  switch (params.intent) {
    case 'mix-save':
      return slug
        ? { href: routes.mix(slug), notice: 'Choose Save to Library from the mix menu to finish.' }
        : null
    case 'show-follow':
      return slug
        ? {
            href: { pathname: '/show/[slug]', params: { slug } },
            notice: 'Choose Follow on the show to finish.',
          }
        : null
    case 'player-save':
      return {
        href: routes.player,
        notice: 'Choose Save to Library from the player menu to finish.',
      }
    case 'share-pile':
      return {
        href: '/expo-sharing',
        notice: 'Your share is still waiting. Choose Add to To hear to continue.',
      }
    case 'share-reminder':
      return {
        href: '/expo-sharing',
        notice: "Your share is still waiting. Choose Remind me when it's out to continue.",
      }
    case 'drafts':
      return { href: routes.writing, notice: null }
    case 'compose':
      return { href: routes.compose, notice: null }
    default:
      return null
  }
}
