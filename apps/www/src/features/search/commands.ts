import { makeAutocompleteFilter } from '@effect/ui-kit'
import { canCreatePosts } from '@gbfm/core/roles'

import type { Principal } from '../../domain/principal'
import { signInHref } from '../../page/auth/links'
import type { Theme } from '../../theme'
import type { GlyphName } from '../../ui/icons'
import { navigationPathname } from '../navigation/links'

export type PaletteCommandAction =
  | { readonly _tag: 'Navigate'; readonly href: string }
  | { readonly _tag: 'SignOut' }
  | { readonly _tag: 'CycleTheme' }

export type PaletteCommandGroup = 'Account' | 'Create' | 'Navigate' | 'Preferences'

export type PaletteCommand = {
  readonly id: string
  readonly group: PaletteCommandGroup
  readonly label: string
  readonly detail?: string
  readonly icon: GlyphName
  readonly keywords: string
  readonly action: PaletteCommandAction
}

const nextThemeLabel = (theme: Theme | null): string => {
  if (theme === 'system') return 'light'
  if (theme === 'light') return 'dark'
  if (theme === 'dark') return 'system'
  return 'Light / Dark / System'
}

export const buildPaletteCommands = ({
  principal,
  principalKnown,
  currentPath,
  theme,
}: {
  readonly principal: Principal | null
  readonly principalKnown: boolean
  readonly currentPath: string
  readonly theme: Theme | null
}): ReadonlyArray<PaletteCommand> => {
  const pathname = navigationPathname(currentPath)
  const items: Array<PaletteCommand> = []

  if (principalKnown) {
    if (principal) {
      items.push(
        {
          id: 'account:dashboard',
          group: 'Account',
          label: 'Dashboard',
          detail: principal.username ? `@${principal.username}` : (principal.name ?? undefined),
          icon: 'dashboard',
          keywords: 'account dashboard studio profile settings',
          action: { _tag: 'Navigate', href: '/dashboard' },
        },
        {
          id: 'account:listening',
          group: 'Account',
          label: 'Listening pile',
          icon: 'music',
          keywords: 'listening pile saved queue music',
          action: { _tag: 'Navigate', href: '/listening' },
        },
        {
          id: 'account:profile',
          group: 'Account',
          label: 'Edit profile',
          icon: 'user',
          keywords: 'account edit profile bio avatar',
          action: { _tag: 'Navigate', href: '/dashboard/profile' },
        },
        {
          id: 'account:sign-out',
          group: 'Account',
          label: 'Sign out',
          icon: 'logOut',
          keywords: 'logout log out sign out auth session',
          action: { _tag: 'SignOut' },
        },
      )

      if (canCreatePosts(principal.role)) {
        items.push(
          {
            id: 'create:new-post',
            group: 'Create',
            label: 'New post',
            icon: 'compose',
            keywords: 'create compose publish tweet editorial mix',
            action: { _tag: 'Navigate', href: '/new' },
          },
          {
            id: 'create:my-content',
            group: 'Create',
            label: 'My content',
            icon: 'list',
            keywords: 'drafts posts mixes studio content',
            action: { _tag: 'Navigate', href: '/dashboard/content' },
          },
        )
      }
    } else {
      items.push(
        {
          id: 'account:sign-in',
          group: 'Account',
          label: 'Log in',
          detail: 'Sign in to your account',
          icon: 'logIn',
          keywords: 'login log in sign in auth account session',
          action: { _tag: 'Navigate', href: signInHref(pathname) },
        },
        {
          id: 'account:sign-up',
          group: 'Account',
          label: 'Sign up',
          detail: 'Create an account',
          icon: 'user',
          keywords: 'signup sign up register create account auth',
          action: { _tag: 'Navigate', href: '/auth/sign-up' },
        },
      )
    }
  }

  items.push(
    {
      id: 'nav:home',
      group: 'Navigate',
      label: 'Home',
      icon: 'home',
      keywords: 'home start index',
      action: { _tag: 'Navigate', href: '/' },
    },
    {
      id: 'nav:shows',
      group: 'Navigate',
      label: 'Radio Shows',
      icon: 'radio',
      keywords: 'radio shows episodes',
      action: { _tag: 'Navigate', href: '/shows' },
    },
    {
      id: 'nav:mixes',
      group: 'Navigate',
      label: 'Mixes',
      icon: 'disc',
      keywords: 'mixes audio dj sets archive',
      action: { _tag: 'Navigate', href: '/mixes' },
    },
  )

  if (principal?.role === 'admin') {
    items.push({
      id: 'nav:collections',
      group: 'Navigate',
      label: 'Collections',
      icon: 'listPlus',
      keywords: 'collections admin curated',
      action: { _tag: 'Navigate', href: '/collections' },
    })
  }

  items.push(
    {
      id: 'nav:editorial',
      group: 'Navigate',
      label: 'Editorial',
      icon: 'editorial',
      keywords: 'editorial articles writing stories blog',
      action: { _tag: 'Navigate', href: '/editorial' },
    },
    {
      id: 'nav:tweets',
      group: 'Navigate',
      label: 'Tweets',
      icon: 'message',
      keywords: 'tweets micro posts feed',
      action: { _tag: 'Navigate', href: '/tweets' },
    },
    {
      id: 'nav:labels',
      group: 'Navigate',
      label: 'Record Labels',
      icon: 'album',
      keywords: 'record labels releases catalog',
      action: { _tag: 'Navigate', href: '/labels' },
    },
    {
      id: 'nav:subscribe',
      group: 'Navigate',
      label: 'Subscribe',
      icon: 'mail',
      keywords: 'subscribe newsletter email',
      action: { _tag: 'Navigate', href: '/subscribe' },
    },
    {
      id: 'nav:about',
      group: 'Navigate',
      label: 'About',
      icon: 'info',
      keywords: 'about info station',
      action: { _tag: 'Navigate', href: '/about' },
    },
    {
      id: 'pref:theme',
      group: 'Preferences',
      label: theme ? `Theme: ${theme}` : 'Cycle theme',
      detail: theme ? `Switch to ${nextThemeLabel(theme)}` : nextThemeLabel(theme),
      icon: 'monitor',
      keywords: 'theme appearance dark light system mode color',
      action: { _tag: 'CycleTheme' },
    },
  )

  return items
}

export const filterPaletteCommands = (
  commands: ReadonlyArray<PaletteCommand>,
  rawQuery: string,
): ReadonlyArray<PaletteCommand> => {
  const query = rawQuery.trim()
  if (!query) return commands

  const filter = makeAutocompleteFilter()

  return commands.filter(
    (command) =>
      filter.contains(command.label, query) ||
      filter.contains(command.keywords, query) ||
      (command.detail !== undefined && filter.contains(command.detail, query)),
  )
}
