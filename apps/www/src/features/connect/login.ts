import type { ClientLogoUrl } from '../../domain/auth/client-logo'
import type { PendingContinuation } from '../../domain/auth/connect'
import type { ResolvedTheme } from '../../theme'
import { appIdentity, connectionDocument, escape } from './document'

export const connectionLoginDocument = (
  {
    continuation,
    clientName,
    clientLogo,
    email = '',
    error,
  }: {
    readonly continuation: PendingContinuation
    readonly clientName: string
    readonly clientLogo?: ClientLogoUrl
    readonly email?: string
    readonly error?: string
  },
  theme?: ResolvedTheme,
) =>
  connectionDocument(
    `Sign in to connect ${clientName}`,
    `<div class="title-group">${appIdentity(clientName, clientLogo)}<h1>Connect ${escape(clientName)}</h1>
<p class="subtitle">Sign in with a creator, editor or admin account. You will review access next.</p></div>
${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}
<form class="fields" method="post" action="/connect/gbfm/sign-in">
<input type="hidden" name="oauth_query" value="${escape(continuation.query)}">
<div class="field"><label for="email">Email</label><input id="email" type="email" name="email" autocomplete="username" required value="${escape(email)}"></div>
<div class="field"><label for="password">Password</label><input id="password" type="password" name="password" autocomplete="current-password" required></div>
<div class="actions"><button class="primary" type="submit">Sign in and continue</button></div></form>
<div class="links"><form method="post" action="/connect/gbfm/cancel"><input type="hidden" name="oauth_query" value="${escape(continuation.query)}"><button class="quiet" type="submit">Cancel connection</button></form><a href="/auth/forgot-password" title="After resetting, start the connection again from your app">Forgot password?</a></div>`,
    theme,
  )
