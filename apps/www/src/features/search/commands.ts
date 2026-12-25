import { UiSchema } from '@effect/ui'
import { makeAutocompleteFilter } from '@effect/ui-kit'
import { canCreatePosts } from '@gbfm/core/roles'
import { Match, Schema } from 'effect'

import type { Principal } from '../../domain/principal'
import { signInHref } from '../../page/auth/links'
import type { Theme } from '../../theme'
import type { GlyphName } from '../../ui/icons'
import { navigationPathname } from '../navigation/links'

export const PaletteCommandAction = UiSchema.TaggedEnum({
  Navigate: { href: Schema.String },
  SignOut: {},
  CycleTheme: {},
})

export type PaletteCommandAction = typeof PaletteCommandAction.Type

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

const nextThemeLabel = (theme: Theme | null): string =>
  Match.value(theme).pipe(
    Match.when('system', () => 'light'),
    Match.when('light', () => 'dark'),
    Match.when('dark', () => 'system'),
    Match.when(null, () => 'Light / Dark / System'),
    Match.exhaustive,
  )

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
          action: PaletteCommandAction.Navigate({ href: '/dashboard' }),
        },
        {
          id: 'account:listening',
          group: 'Account',
          label: 'Listening pile',
          icon: 'music',
          keywords: 'listening pile saved queue music',
          action: PaletteCommandAction.Navigate({ href: '/listening' }),
        },
        {
          id: 'account:profile',
          group: 'Account',
          label: 'Edit profile',
          icon: 'user',
          keywords: 'account edit profile bio avatar',
          action: PaletteCommandAction.Navigate({ href: '/dashboard/profile' }),
        },
        {
          id: 'account:sign-out',
          group: 'Account',
          label: 'Sign out',
          icon: 'logOut',
          keywords: 'logout log out sign out auth session',
          action: PaletteCommandAction.SignOut(),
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
            action: PaletteCommandAction.Navigate({ href: '/new' }),
          },
          {
            id: 'create:my-content',
            group: 'Create',
            label: 'My content',
            icon: 'list',
            keywords: 'drafts posts mixes studio content',
            action: PaletteCommandAction.Navigate({ href: '/dashboard/content' }),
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
          action: PaletteCommandAction.Navigate({ href: signInHref(pathname) }),
        },
        {
          id: 'account:sign-up',
          group: 'Account',
          label: 'Sign up',
          detail: 'Create an account',
          icon: 'user',
          keywords: 'signup sign up register create account auth',
          action: PaletteCommandAction.Navigate({ href: '/auth/sign-up' }),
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
      action: PaletteCommandAction.Navigate({ href: '/' }),
    },
    {
      id: 'nav:shows',
      group: 'Navigate',
      label: 'Radio Shows',
      icon: 'radio',
      keywords: 'radio shows episodes',
      action: PaletteCommandAction.Navigate({ href: '/shows' }),
    },
    {
      id: 'nav:mixes',
      group: 'Navigate',
      label: 'Mixes',
      icon: 'disc',
      keywords: 'mixes audio dj sets archive',
      action: PaletteCommandAction.Navigate({ href: '/mixes' }),
    },
  )

  if (principal?.role === 'admin') {
    items.push({
      id: 'nav:collections',
      group: 'Navigate',
      label: 'Collections',
      icon: 'listPlus',
      keywords: 'collections admin curated',
      action: PaletteCommandAction.Navigate({ href: '/collections' }),
    })
  }

  items.push(
    {
      id: 'nav:editorial',
      group: 'Navigate',
      label: 'Editorial',
      icon: 'editorial',
      keywords: 'editorial articles writing stories blog',
      action: PaletteCommandAction.Navigate({ href: '/editorial' }),
    },
    {
      id: 'nav:tweets',
      group: 'Navigate',
      label: 'Tweets',
      icon: 'message',
      keywords: 'tweets micro posts feed',
      action: PaletteCommandAction.Navigate({ href: '/tweets' }),
    },
    {
      id: 'nav:labels',
      group: 'Navigate',
      label: 'Record Labels',
      icon: 'album',
      keywords: 'record labels releases catalog',
      action: PaletteCommandAction.Navigate({ href: '/labels' }),
    },
    {
      id: 'nav:subscribe',
      group: 'Navigate',
      label: 'Subscribe',
      icon: 'mail',
      keywords: 'subscribe newsletter email',
      action: PaletteCommandAction.Navigate({ href: '/subscribe' }),
    },
    {
      id: 'nav:about',
      group: 'Navigate',
      label: 'About',
      icon: 'info',
      keywords: 'about info station',
      action: PaletteCommandAction.Navigate({ href: '/about' }),
    },
    {
      id: 'pref:theme',
      group: 'Preferences',
      label: theme ? `Theme: ${theme}` : 'Cycle theme',
      detail: theme ? `Switch to ${nextThemeLabel(theme)}` : nextThemeLabel(theme),
      icon: 'monitor',
      keywords: 'theme appearance dark light system mode color',
      action: PaletteCommandAction.CycleTheme(),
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
