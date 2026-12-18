import type { PendingContinuation } from '../../domain/auth/connect'
import { appIdentity, connectionDocument, escape } from './document'

export const listeningLoginDocument = ({
  continuation,
  clientName,
  email,
  error,
}: {
  readonly continuation: PendingContinuation
  readonly clientName: string
  readonly email?: string | undefined
  readonly error?: string
}) => {
  const query = `<input type="hidden" name="oauth_query" value="${escape(continuation.query)}">`

  const emailField = email
    ? `<input type="hidden" name="email" value="${escape(email)}">`
    : `<label for="email">Email address</label><input id="email" name="email" type="email" autocomplete="email" maxlength="254" required autofocus>`

  const form = email
    ? `<p>Enter the six-digit code sent to <strong>${escape(email)}</strong>.</p>
<form method="post" action="/connect/gbfm/listening/verify">${query}${emailField}
<label for="code">Sign-in code</label><input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" minlength="6" maxlength="6" pattern="[0-9]{6}" required autofocus>
<button class="primary" type="submit">Verify code</button></form>
<div class="links"><form method="post" action="/connect/gbfm/listening/code">${query}${emailField}<button class="quiet" type="submit">Send another code</button></form>
<a href="/connect/gbfm?${escape(continuation.query)}">Use a different email</a></div>`
    : `<p>We’ll email you a sign-in code. If you’re new to Goosebumps FM, we’ll create an account without subscribing you to marketing emails.</p>
<form method="post" action="/connect/gbfm/listening/code">${query}${emailField}
<button class="primary" type="submit">Email me a code</button></form>`

  return connectionDocument(
    'Sign in to Goosebumps FM',
    `${appIdentity(clientName)}<h1>Sign in to Goosebumps FM</h1>${error ? `<p role="alert">${escape(error)}</p>` : ''}${form}
<div class="links"><form method="post" action="/connect/gbfm/cancel">${query}<button class="quiet" type="submit">Cancel</button></form></div>`,
  )
}
