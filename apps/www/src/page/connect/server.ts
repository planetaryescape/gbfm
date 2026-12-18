import { Option, Schema } from 'effect'

import { permissionsUnavailableDocument } from '../../features/connect/document'
import { listeningLoginDocument } from '../../features/connect/listening-login'
import { connectionLoginDocument } from '../../features/connect/login'
import {
  connectionFailure as failure,
  connectionRedirect as redirect,
  connectionResponse,
  withConnectionCookies,
} from '../../features/connect/response'
import { consentDocument } from '../../features/connect/view'
import { apiRequest } from '../../server/api'
import type * as Server from '../../server/http-result'
import { authErrorKey, authErrorMessages, readAuthErrorCode } from '../auth/errors'
import { consentFormActionSource } from './callback'
import { connectionIssuer } from './configuration'
import { providerRedirect } from './continuation'
import {
  ConsentState,
  Continuation,
  type PendingContinuation,
  parseContinuation,
  ProviderOutcome,
} from './domain'
import { loadConnection } from './load'

const loginDocument = (
  state: Parameters<typeof connectionLoginDocument>[0] & {
    readonly listeningRoom?: true
  },
) => (state.listeningRoom ? listeningLoginDocument(state) : connectionLoginDocument(state))

const providerResponse = async (
  response: Response,
  url: URL,
  continuation: PendingContinuation,
  onLoginRedirect?: () => Server.Responded,
) =>
  ProviderOutcome.match(await providerRedirect(response, url.origin, continuation.query), {
    Redirect: ({ location, cookies }) =>
      onLoginRedirect && URL.parse(location, url.origin)?.pathname === '/connect/gbfm'
        ? withConnectionCookies(onLoginRedirect(), cookies)
        : redirect(location, cookies),
    Rejected: ({ status }) =>
      withConnectionCookies(failure(status, continuation), response.headers.getSetCookie()),
  })

const connectionPage = async (request: Request, continuation: PendingContinuation) => {
  const url = new URL(request.url)
  const { state, cookies } = await loadConnection(request, continuation)

  const result = await ConsentState.match(state, {
    Failed: async ({ status }) => failure(status),
    PermissionsUnavailable: async (state) =>
      connectionResponse(permissionsUnavailableDocument(state), undefined, 409),
    LoginRequired: async (state) =>
      connectionResponse(loginDocument(state), continuation, 200, state.clientLogo),
    Verified: async (state) => {
      if (!consentFormActionSource(state)) return failure(502)

      if (url.pathname === '/connect/gbfm/consent')
        return connectionResponse(consentDocument(state), continuation, 200, state.clientLogo)

      const response = await apiRequest(request, '/auth/oauth2/continue', {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          origin: url.origin,
        },
        body: JSON.stringify({ postLogin: true, oauth_query: continuation.query }),
      })

      return providerResponse(response, url, continuation, () => {
        const error = 'For this connection, the app requires you to sign in again.'

        const document = state.listeningRoom
          ? listeningLoginDocument({ ...state, error })
          : connectionLoginDocument({ ...state, email: state.account.email, error })

        return connectionResponse(document, continuation, 200, state.clientLogo)
      })
    },
  })

  return withConnectionCookies(result, cookies)
}

const consentDecision = async (
  request: Request,
  continuation: PendingContinuation,
  decision: 'allow' | 'deny',
) => {
  const url = new URL(request.url)

  const response = await apiRequest(request, '/auth/oauth2/consent', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: url.origin },
    body: JSON.stringify({ accept: decision === 'allow', oauth_query: continuation.query }),
  })

  return providerResponse(response, url, continuation)
}

const connectionAction = async (
  request: Request,
  continuation: PendingContinuation,
  form: FormData,
) => {
  const url = new URL(request.url)

  if (url.pathname === '/connect/gbfm/consent') {
    const decision = form.get('decision')

    if (decision !== 'allow' && decision !== 'deny') return failure(400)

    return consentDecision(request, continuation, decision)
  }

  if (url.pathname === '/connect/gbfm/sign-in') return signIn(request, continuation, form)

  if (['/connect/gbfm/listening/code', '/connect/gbfm/listening/verify'].includes(url.pathname))
    return listeningLoginAction(request, continuation, form)

  if (!['/connect/gbfm/account', '/connect/gbfm/cancel'].includes(url.pathname)) return failure(404)
  const { state, cookies } = await loadConnection(request, continuation)

  return withConnectionCookies(await actOnConnection(request, continuation, state), cookies)
}

const listeningLoginAction = async (
  request: Request,
  continuation: PendingContinuation,
  form: FormData,
) => {
  const url = new URL(request.url)
  const verifying = url.pathname.endsWith('/verify')

  const email = Schema.decodeUnknownOption(Schema.NonEmptyString.check(Schema.isMaxLength(254)))(
    form.get('email'),
  ).pipe(Option.getOrUndefined)

  const code = Schema.decodeUnknownOption(Schema.String.check(Schema.isPattern(/^\d{6}$/)))(
    form.get('code'),
  ).pipe(Option.getOrUndefined)

  if (!email || (verifying && !code)) return failure(400, continuation)

  const { state, cookies } = await loadConnection(request, continuation)

  if (
    (!ConsentState.guards.LoginRequired(state) && !ConsentState.guards.Verified(state)) ||
    !state.listeningRoom
  )
    return failure(400)

  const response = await apiRequest(
    request,
    verifying ? '/auth/sign-in/email-otp' : '/auth/email-otp/send-verification-otp',
    {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        origin: url.origin,
      },
      body: JSON.stringify({
        email,
        oauth_query: continuation.query,
        ...(verifying ? { otp: code } : { type: 'sign-in' }),
      }),
    },
  )

  if (response.ok && verifying) return providerResponse(response, url, continuation)

  const issuedCookies = [...cookies, ...response.headers.getSetCookie()]
  const errorCode = await readAuthErrorCode(response)

  if (errorCode === 'LISTENING_RESTART' || response.status >= 500)
    return withConnectionCookies(failure(response.status, continuation), issuedCookies)

  let error: string | undefined

  if (response.status === 429) error = 'Wait a minute before trying again.'
  else if (!response.ok && verifying)
    error = 'That code is unavailable or incorrect. Check it or request another code.'
  else if (!response.ok) error = 'Enter a valid email address.'

  return withConnectionCookies(
    connectionResponse(
      listeningLoginDocument({
        ...state,
        email: response.ok || verifying || response.status === 429 ? email : undefined,
        error,
      }),
      continuation,
      response.status,
    ),
    issuedCookies,
  )
}

const actOnConnection = async (
  request: Request,
  continuation: PendingContinuation,
  state: typeof ConsentState.Type,
) => {
  const url = new URL(request.url)

  if (ConsentState.guards.Failed(state)) return failure(state.status)

  if (ConsentState.guards.PermissionsUnavailable(state))
    return connectionResponse(permissionsUnavailableDocument(state), undefined, 409)

  const headers = {
    'content-type': 'application/json',
    accept: 'application/json',
    origin: url.origin,
  }

  if (url.pathname === '/connect/gbfm/cancel') {
    if (ConsentState.guards.Verified(state)) return consentDecision(request, continuation, 'deny')
    const issuer = await connectionIssuer()

    if (!issuer || !consentFormActionSource({ continuation })) return failure(502)
    const query = new URLSearchParams(continuation.query)
    const mode = query.get('response_mode')

    if (mode !== null && mode !== 'query') return failure(400)
    const callback = new URL(query.get('redirect_uri') ?? '')
    callback.searchParams.set('error', 'access_denied')
    callback.searchParams.set('error_description', 'The user cancelled the connection')
    callback.searchParams.set('iss', issuer)
    const clientState = query.get('state')

    if (clientState) callback.searchParams.set('state', clientState)

    return redirect(callback.href)
  }

  if (url.pathname === '/connect/gbfm/account') {
    const response = await apiRequest(request, '/auth/sign-out', {
      method: 'POST',
      headers,
      body: '{}',
    })

    return response.ok
      ? redirect(`/connect/gbfm?${continuation.query}`, response.headers.getSetCookie())
      : failure(response.status)
  }

  return failure(404)
}

const signIn = async (request: Request, continuation: PendingContinuation, form: FormData) => {
  const url = new URL(request.url)

  const credentials = Option.getOrNull(
    Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String, password: Schema.String }))({
      email: form.get('email'),
      password: form.get('password'),
    }),
  )

  if (!credentials) return failure(400)

  const response = await apiRequest(request, '/auth/sign-in/email', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: url.origin },
    body: JSON.stringify({ ...credentials, oauth_query: continuation.query }),
  })

  if (!response.ok) {
    if (response.status >= 500) return failure(response.status, continuation)
    const code = await readAuthErrorCode(response)

    if (response.status === 403 && code === 'EDITORIAL_PERMISSION_REQUIRED')
      return failure(403, continuation)
    const error = authErrorMessages[authErrorKey(response.status, code)]
    const { state, cookies } = await loadConnection(request, continuation)

    if (ConsentState.guards.PermissionsUnavailable(state))
      return withConnectionCookies(
        connectionResponse(permissionsUnavailableDocument(state), undefined, 409),
        [...cookies, ...response.headers.getSetCookie()],
      )

    const result = ConsentState.guards.Failed(state)
      ? failure(state.status)
      : connectionResponse(
          connectionLoginDocument({ ...state, email: credentials.email, error }),
          continuation,
          response.status,
          state.clientLogo,
        )

    return withConnectionCookies(result, [...cookies, ...response.headers.getSetCookie()])
  }

  return providerResponse(response, url, continuation)
}

export const handleConnection = async (request: Request): Promise<Server.Responded> => {
  const url = new URL(request.url)

  if (!['GET', 'POST'].includes(request.method)) return failure(405)

  if (request.method === 'POST' && request.headers.get('origin') !== url.origin) return failure(403)
  const form = request.method === 'POST' ? await request.formData().catch(() => null) : null

  const query = Option.getOrNull(
    Schema.decodeUnknownOption(Schema.String)(form?.get('oauth_query')),
  )

  if (request.method === 'POST' && query === null) return failure(400)

  return Continuation.match(
    parseContinuation(query === null ? url.searchParams : new URLSearchParams(query)),
    {
      Missing: async () => failure(400),
      Rejected: async () => failure(400),
      PendingVerification: async (continuation) => {
        if (form) return connectionAction(request, continuation, form)

        if (!['/connect/gbfm', '/connect/gbfm/consent'].includes(url.pathname)) return failure(404)

        return connectionPage(request, continuation)
      },
    },
  )
}
