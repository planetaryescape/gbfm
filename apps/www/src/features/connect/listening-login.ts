import type { PendingContinuation } from '../../domain/auth/connect'
import type { ResolvedTheme } from '../../theme'
import { appIdentity, connectionDocument, escape } from './document'

export const listeningLoginDocument = (
  {
    continuation,
    clientName,
    email,
    error,
  }: {
    readonly continuation: PendingContinuation
    readonly clientName: string
    readonly email?: string | undefined
    readonly error?: string
  },
  theme?: ResolvedTheme,
) => {
  const query = `<input type="hidden" name="oauth_query" value="${escape(continuation.query)}">`

  const emailField = email
    ? `<input type="hidden" name="email" value="${escape(email)}">`
    : `<div class="field"><label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required autofocus></div>`

  const form = email
    ? `<p class="subtitle">Enter the six-digit code sent to <strong>${escape(email)}</strong>.</p>
<form class="fields" method="post" action="/connect/gbfm/listening/verify">${query}${emailField}
<div class="field"><label for="code">Sign-in code</label><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="6" pattern="[0-9]{6}" required autofocus></div>
<div class="actions"><button class="primary" type="submit">Verify code</button></div></form>
<div class="links"><form method="post" action="/connect/gbfm/listening/code">${query}${emailField}<button class="quiet" type="submit">Send another code</button></form>
<a href="/connect/gbfm?${escape(continuation.query)}">Use a different email</a></div>`
    : `<p class="subtitle">We’ll email you a sign-in code. If you’re new to Goosebumps FM, we’ll create an account without subscribing you to marketing emails.</p>
<form class="fields" method="post" action="/connect/gbfm/listening/code">${query}${emailField}
<div class="actions"><button class="primary" type="submit">Email me a code</button></div></form>`

  return connectionDocument(
    'Sign in to Goosebumps FM',
    `<div class="title-group">${appIdentity(clientName)}<h1>Sign in to Goosebumps FM</h1></div>${error ? `<p class="error" role="alert">${escape(error)}</p>` : ''}${form}
<div class="links"><form method="post" action="/connect/gbfm/cancel">${query}<button class="quiet" type="submit">Cancel</button></form></div>`,
    theme,
  )
}
