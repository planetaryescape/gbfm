import { Match } from 'effect'

import type { ClientLogoUrl } from '../../domain/auth/client-logo'
import type { PendingContinuation } from '../../domain/auth/connect'
import type { ResolvedTheme } from '../../theme'
import { brandDefs, brandMark, brandWordmark } from './brand'
import { connectionPair, icons } from './icons'
import { connectionStyles } from './styles'

export const escape = (value: string) =>
  value.replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`)

export const connectionDocument = (title: string, content: string, theme?: ResolvedTheme) => {
  const themeAttr = theme ? ` data-theme="${theme}"` : ''

  return `<!doctype html>
<html lang="en"${themeAttr}><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="strict-origin"><meta name="robots" content="noindex,nofollow"><title>${escape(title)} | Goosebumps FM</title>
<style>${connectionStyles}</style></head><body>${brandDefs}<div class="connect-page"><div class="connect-backdrop" aria-hidden="true">${brandMark}</div><main class="connect-panel"><header class="connect-header"><a class="brand" href="/" aria-label="Goosebumps FM">${brandWordmark}</a><p class="eyebrow">App connection</p></header>${content}</main></div></body></html>`
}

export const appIdentity = (name: string, logo?: ClientLogoUrl) =>
  connectionPair(
    escape(Array.from(name.trim())[0]?.toUpperCase() ?? '?'),
    logo ? escape(logo) : undefined,
  )

export const connectionErrorDocument = (
  status: number,
  continuation?: PendingContinuation,
  theme?: ResolvedTheme,
) => {
  const title = Match.value(status).pipe(
    Match.when(409, () => 'Requested permissions are unavailable'),
    Match.when(403, () => 'This account cannot connect'),
    Match.orElse(() => 'Connection not completed'),
  )

  let detail = 'This request expired. Start again from your app.'

  if (status === 409)
    detail =
      'This connection cannot receive all requested permissions. Ask the operator to check this environment’s policy and the app registration, then start a fresh authorization from your app. Signing in again alone cannot add permissions.'
  else if (status === 403) detail = 'Connections need a creator, editor or admin account.'
  else if (status >= 500) detail = 'Something went wrong. Try again from your app.'

  return connectionDocument(
    title,
    `<div class="status">${icons.alert}</div><div class="title-group"><h1>${title}</h1><p class="subtitle">${detail}</p></div><div class="actions">${status === 403 && continuation ? `<form method="post" action="/connect/gbfm/account"><input type="hidden" name="oauth_query" value="${escape(continuation.query)}"><button class="primary" type="submit">Use another account (signs you out)</button></form>` : ''}<a class="button" href="/">Back to Goosebumps FM</a></div>`,
    theme,
  )
}

export const permissionsUnavailableDocument = (
  state: {
    readonly requested: ReadonlyArray<string>
    readonly available: ReadonlyArray<string>
    readonly blocked: ReadonlyArray<string>
  },
  theme?: ResolvedTheme,
) =>
  connectionDocument(
    'Requested permissions are unavailable',
    `<div class="status">${icons.alert}</div><div class="title-group"><h1>Requested permissions are unavailable</h1><p class="subtitle">This GBFM environment has not enabled every permission your app requested. No permission upgrade has been approved.</p></div><div class="policy-grid"><div class="policy-block"><h2>Requested</h2><p>${escape(state.requested.join(', '))}</p></div><div class="policy-block"><h2>Available in this environment</h2><p>${escape(state.available.join(', ') || 'None')}</p></div><div class="policy-block blocked"><h2>Not enabled</h2><p>${escape(state.blocked.join(', '))}</p></div></div><p class="subtitle">An operator must enable these permissions before you reconnect. Signing in again or refreshing a token cannot enable them.</p><div class="actions"><a class="button" href="/dashboard/connections">View your current connections</a></div>`,
    theme,
  )

export { connectionStyles } from './styles'
