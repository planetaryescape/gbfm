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
import { readThemeCookie, type ResolvedTheme } from '../../theme'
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
  theme?: ResolvedTheme,
) =>
  state.listeningRoom ? listeningLoginDocument(state, theme) : connectionLoginDocument(state, theme)

const providerResponse = async (
  response: Response,
  url: URL,
  continuation: PendingContinuation,
  options?: {
    readonly theme?: ResolvedTheme
    readonly onLoginRedirect?: () => Server.Responded
    readonly onConsentRedirect?: (next: PendingContinuation) => Server.Responded | null
  },
) =>
  ProviderOutcome.match(await providerRedirect(response, url.origin, continuation.query), {
    Redirect: ({ location, cookies }) => {
      const target = URL.parse(location, url.origin)

      if (target?.origin === url.origin && target.pathname === '/connect/gbfm')
        return options?.onLoginRedirect
          ? withConnectionCookies(options.onLoginRedirect(), cookies)
          : redirect(location, cookies)

      if (
        options?.onConsentRedirect &&
        target?.origin === url.origin &&
        target.pathname === '/connect/gbfm/consent'
      ) {
        const next = parseContinuation(target.searchParams)

        if (Continuation.guards.PendingVerification(next)) {
          const rendered = options.onConsentRedirect(next)

          if (rendered) return withConnectionCookies(rendered, cookies)
        }
      }

      return redirect(location, cookies)
    },
    Rejected: ({ status }) =>
      withConnectionCookies(
        failure(status, continuation, options?.theme),
        response.headers.getSetCookie(),
      ),
  })

const hasSessionCookie = (request: Request) =>
  /\bsession_token=/.test(request.headers.get('cookie') ?? '')

const requestContinue = (request: Request, url: URL, continuation: PendingContinuation) =>
  apiRequest(request, '/auth/oauth2/continue', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      origin: url.origin,
    },
    body: JSON.stringify({ postLogin: true, oauth_query: continuation.query }),
  })

const connectionPage = async (
  request: Request,
  continuation: PendingContinuation,
  theme?: ResolvedTheme,
) => {
  const url = new URL(request.url)

  const prefetchContinue =
    url.pathname === '/connect/gbfm' &&
    hasSessionCookie(request) &&
    consentFormActionSource({ continuation }) !== null

  const [{ state, cookies }, prefetchedContinue] = await Promise.all([
    loadConnection(request, continuation),
    prefetchContinue ? requestContinue(request, url, continuation) : Promise.resolve(undefined),
  ])

  if (prefetchedContinue && !ConsentState.guards.Verified(state))
    await prefetchedContinue.body?.cancel()

  const result = await ConsentState.match(state, {
    Failed: async ({ status }) => failure(status, undefined, theme),
    PermissionsUnavailable: async (state) =>
      connectionResponse(permissionsUnavailableDocument(state, theme), undefined, 409),
    LoginRequired: async (state) =>
      connectionResponse(loginDocument(state, theme), continuation, 200, state.clientLogo),
    Verified: async (state) => {
      if (!consentFormActionSource(state)) {
        await prefetchedContinue?.body?.cancel()

        return failure(502, undefined, theme)
      }

      if (url.pathname === '/connect/gbfm/consent')
        return connectionResponse(
          consentDocument(state, theme),
          continuation,
          200,
          state.clientLogo,
        )

      const response = prefetchedContinue ?? (await requestContinue(request, url, continuation))

      return providerResponse(response, url, continuation, {
        theme,
        onLoginRedirect: () => {
          const error = 'For this connection, the app requires you to sign in again.'

          const document = state.listeningRoom
            ? listeningLoginDocument({ ...state, error }, theme)
            : connectionLoginDocument({ ...state, email: state.account.email, error }, theme)

          return connectionResponse(document, continuation, 200, state.clientLogo)
        },
        onConsentRedirect: (next) =>
          consentFormActionSource({ continuation: next })
            ? connectionResponse(
                consentDocument({ ...state, continuation: next }, theme),
                next,
                200,
                state.clientLogo,
              )
            : null,
      })
    },
  })

  return withConnectionCookies(result, cookies)
}

const consentDecision = async (
  request: Request,
  continuation: PendingContinuation,
  decision: 'allow' | 'deny',
  theme?: ResolvedTheme,
) => {
  const url = new URL(request.url)

  const response = await apiRequest(request, '/auth/oauth2/consent', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: url.origin },
    body: JSON.stringify({ accept: decision === 'allow', oauth_query: continuation.query }),
  })

  return providerResponse(response, url, continuation, { theme })
}

const connectionAction = async (
  request: Request,
  continuation: PendingContinuation,
  form: FormData,
  theme?: ResolvedTheme,
) => {
  const url = new URL(request.url)

  if (url.pathname === '/connect/gbfm/consent') {
    const decision = form.get('decision')

    if (decision !== 'allow' && decision !== 'deny') return failure(400, undefined, theme)

    return consentDecision(request, continuation, decision, theme)
  }

  if (url.pathname === '/connect/gbfm/sign-in') return signIn(request, continuation, form, theme)

  if (['/connect/gbfm/listening/code', '/connect/gbfm/listening/verify'].includes(url.pathname))
    return listeningLoginAction(request, continuation, form, theme)

  if (!['/connect/gbfm/account', '/connect/gbfm/cancel'].includes(url.pathname))
    return failure(404, undefined, theme)
  const { state, cookies } = await loadConnection(request, continuation)

  return withConnectionCookies(await actOnConnection(request, continuation, state, theme), cookies)
}

const listeningLoginAction = async (
  request: Request,
  continuation: PendingContinuation,
  form: FormData,
  theme?: ResolvedTheme,
) => {
  const url = new URL(request.url)
  const verifying = url.pathname.endsWith('/verify')

  const email = Schema.decodeUnknownOption(Schema.NonEmptyString.check(Schema.isMaxLength(254)))(
    form.get('email'),
  ).pipe(Option.getOrUndefined)

  const code = Schema.decodeUnknownOption(Schema.String.check(Schema.isPattern(/^\d{6}$/)))(
    form.get('code'),
  ).pipe(Option.getOrUndefined)

  if (!email || (verifying && !code)) return failure(400, continuation, theme)

  const { state, cookies } = await loadConnection(request, continuation)

  if (
    (!ConsentState.guards.LoginRequired(state) && !ConsentState.guards.Verified(state)) ||
    !state.listeningRoom
  )
    return failure(400, undefined, theme)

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

  if (response.ok && verifying) return providerResponse(response, url, continuation, { theme })

  const issuedCookies = [...cookies, ...response.headers.getSetCookie()]
  const errorCode = await readAuthErrorCode(response)

  if (errorCode === 'LISTENING_RESTART' || response.status >= 500)
    return withConnectionCookies(failure(response.status, continuation, theme), issuedCookies)

  let error: string | undefined

  if (response.status === 429) error = 'Wait a minute before trying again.'
  else if (!response.ok && verifying)
    error = 'That code is unavailable or incorrect. Check it or request another code.'
  else if (!response.ok) error = 'Enter a valid email address.'

  return withConnectionCookies(
    connectionResponse(
      listeningLoginDocument(
        {
          ...state,
          email: response.ok || verifying || response.status === 429 ? email : undefined,
          error,
        },
        theme,
      ),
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
  theme?: ResolvedTheme,
) => {
  const url = new URL(request.url)

  if (ConsentState.guards.Failed(state)) return failure(state.status, undefined, theme)

  if (ConsentState.guards.PermissionsUnavailable(state))
    return connectionResponse(permissionsUnavailableDocument(state, theme), undefined, 409)

  const headers = {
    'content-type': 'application/json',
    accept: 'application/json',
    origin: url.origin,
  }

  if (url.pathname === '/connect/gbfm/cancel') {
    if (ConsentState.guards.Verified(state))
      return consentDecision(request, continuation, 'deny', theme)
    const issuer = await connectionIssuer()

    if (!issuer || !consentFormActionSource({ continuation })) return failure(502, undefined, theme)
    const query = new URLSearchParams(continuation.query)
    const mode = query.get('response_mode')

    if (mode !== null && mode !== 'query') return failure(400, undefined, theme)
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
      : failure(response.status, undefined, theme)
  }

  return failure(404, undefined, theme)
}

const signIn = async (
  request: Request,
  continuation: PendingContinuation,
  form: FormData,
  theme?: ResolvedTheme,
) => {
  const url = new URL(request.url)

  const credentials = Option.getOrNull(
    Schema.decodeUnknownOption(Schema.Struct({ email: Schema.String, password: Schema.String }))({
      email: form.get('email'),
      password: form.get('password'),
    }),
  )

  if (!credentials) return failure(400, undefined, theme)

  const response = await apiRequest(request, '/auth/sign-in/email', {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', accept: 'application/json', origin: url.origin },
    body: JSON.stringify({ ...credentials, oauth_query: continuation.query }),
  })

  if (!response.ok) {
    if (response.status >= 500) return failure(response.status, continuation, theme)
    const code = await readAuthErrorCode(response)

    if (response.status === 403 && code === 'EDITORIAL_PERMISSION_REQUIRED')
      return failure(403, continuation, theme)
    const error = authErrorMessages[authErrorKey(response.status, code)]
    const { state, cookies } = await loadConnection(request, continuation)

    if (ConsentState.guards.PermissionsUnavailable(state))
      return withConnectionCookies(
        connectionResponse(permissionsUnavailableDocument(state, theme), undefined, 409),
        [...cookies, ...response.headers.getSetCookie()],
      )

    const result = ConsentState.guards.Failed(state)
      ? failure(state.status, undefined, theme)
      : connectionResponse(
          connectionLoginDocument({ ...state, email: credentials.email, error }, theme),
          continuation,
          response.status,
          state.clientLogo,
        )

    return withConnectionCookies(result, [...cookies, ...response.headers.getSetCookie()])
  }

  return providerResponse(response, url, continuation, { theme })
}

export const handleConnection = async (request: Request): Promise<Server.Responded> => {
  const url = new URL(request.url)
  const theme = readThemeCookie(request.headers.get('cookie'))

  if (!['GET', 'POST'].includes(request.method)) return failure(405, undefined, theme)

  if (request.method === 'POST' && request.headers.get('origin') !== url.origin)
    return failure(403, undefined, theme)
  const form = request.method === 'POST' ? await request.formData().catch(() => null) : null

  const query = Option.getOrNull(
    Schema.decodeUnknownOption(Schema.String)(form?.get('oauth_query')),
  )

  if (request.method === 'POST' && query === null) return failure(400, undefined, theme)

  return Continuation.match(
    parseContinuation(query === null ? url.searchParams : new URLSearchParams(query)),
    {
      Missing: async () => failure(400, undefined, theme),
      Rejected: async () => failure(400, undefined, theme),
      PendingVerification: async (continuation) => {
        if (form) return connectionAction(request, continuation, form, theme)

        if (!['/connect/gbfm', '/connect/gbfm/consent'].includes(url.pathname))
          return failure(404, undefined, theme)

        return connectionPage(request, continuation, theme)
      },
    },
  )
}
