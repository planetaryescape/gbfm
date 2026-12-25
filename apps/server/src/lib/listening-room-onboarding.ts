import { AsyncLocalStorage } from 'node:async_hooks'

import { verifyOAuthQueryParams } from '@better-auth/oauth-provider'
import type { BetterAuthPlugin } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { emailOTP } from 'better-auth/plugins'
import { and, eq, gt, sql } from 'drizzle-orm'
import { Option, Schema } from 'effect'

import { user, verification } from '@/db/auth.schema'
import type { DatabaseClient } from '@/db/layer'
import { getOrCreateEmailPreferencesByUserId } from '@/repositories/email-preferences.repository'
import type { ConfigService } from '@/services/config.service'

import { hashEditorialOAuthToken } from './editorial-oauth-token'
import {
  isListeningRoomClient,
  listeningRoomCallback,
  listeningRoomScopes,
} from './listening-room-client'
import type { OAuthRequestCache } from './oauth-request-cache'

const expiresIn = 300

const emailOtpSend = '/email-otp/send-verification-otp'

export const listeningOtpSignIn = '/sign-in/email-otp'

export const listeningAuthRequest = new AsyncLocalStorage<{
  otp?: {
    readonly email: string
    readonly generation: string
    readonly browserKey?: string
    readonly cookieName?: string
  }
  listeningOAuth?: boolean
  manage?: 'create' | 'rotate' | 'read'
  cache?: OAuthRequestCache
}>()

const Email = Schema.String.check(
  Schema.isMaxLength(254),
  Schema.isPattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/),
)

const Query = Schema.NonEmptyString.check(Schema.isMaxLength(16384))

const bodyFields = { email: Email, oauth_query: Query }

const Send = Schema.Struct({ ...bodyFields, type: Schema.Literal('sign-in') })

const SignIn = Schema.Struct({
  ...bodyFields,
  otp: Schema.String.check(Schema.isPattern(/^\d{6}$/)),
})

const restart = () =>
  new APIError('BAD_REQUEST', {
    code: 'LISTENING_RESTART',
    message: 'Start the connection again from the Listening Room',
  })

const matchesScopes = (requested: string) => {
  const scopes = requested.trim().split(/\s+/)

  return (
    scopes.length === listeningRoomScopes.length &&
    listeningRoomScopes.every((scope) => scopes.includes(scope))
  )
}

export const matchesListeningScopes = (scopes: ReadonlyArray<string>) =>
  matchesScopes(scopes.join(' '))

export const isListeningAuthorization = (
  params: URLSearchParams,
  config: ConfigService,
): boolean => {
  const expected = {
    redirect_uri: listeningRoomCallback(config.app.nodeEnv === 'production'),
    resource: config.mcp?.resourceUrl,
    response_type: 'code',
    code_challenge_method: 'S256',
  }

  const singleton = (key: string) => params.getAll(key).length === 1

  return (
    singleton('client_id') &&
    isListeningRoomClient(params.get('client_id') ?? '') &&
    Object.entries(expected).every(
      ([key, value]) => value !== undefined && singleton(key) && params.get(key) === value,
    ) &&
    singleton('scope') &&
    matchesScopes(params.get('scope') ?? '') &&
    singleton('code_challenge') &&
    /^[A-Za-z0-9_-]{43}$/.test(params.get('code_challenge') ?? '') &&
    singleton('state') &&
    /^[A-Za-z0-9_-]{16,256}$/.test(params.get('state') ?? '') &&
    (params.getAll('response_mode').length === 0 ||
      (singleton('response_mode') && params.get('response_mode') === 'query'))
  )
}

export const verifiedListeningQuery = async (
  raw: string,
  secret: string,
  config: ConfigService,
) => {
  if (raw.length > 16384) throw restart()

  const submitted = new URLSearchParams(raw)
  const signed = new Set(submitted.getAll('ba_param'))

  const params = new URLSearchParams(
    [...submitted].filter(([key]) => signed.has(key) || key === 'ba_param' || key === 'sig'),
  )

  if (
    !isListeningAuthorization(params, config) ||
    [...submitted].some(([key]) => key !== 'sig' && key !== 'ba_param' && !signed.has(key)) ||
    !(await verifyOAuthQueryParams(raw, secret))
  )
    throw restart()

  return params
}

export const ensureListeningAccountReady = async (db: DatabaseClient, userId: string) => {
  const [account] = await db
    .select({ origin: user.signupOrigin, verified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1)

  if (!account?.verified)
    throw new APIError('FORBIDDEN', {
      code: 'LISTENING_VERIFY_EMAIL',
      message: 'Verify your email to connect the Listening Room',
    })

  if (account.origin === 'listening_reminder') {
    await getOrCreateEmailPreferencesByUserId(userId, db).catch(() => {
      throw new APIError('SERVICE_UNAVAILABLE', {
        message: 'Account setup is temporarily unavailable',
      })
    })
  }
}

export const listeningOtpIdentifier = async (identifier: string) => {
  const attempt = listeningAuthRequest.getStore()?.otp

  if (!attempt) throw restart()
  const digest = await hashEditorialOAuthToken(JSON.stringify([attempt.generation, identifier]))

  return `listening-otp-code:${digest}`
}

export const listeningOtpPlugin = (
  config: ConfigService,
  db: DatabaseClient,
  send: (email: string, code: string) => Promise<void>,
) => {
  const encoder = new TextEncoder()

  const digest = async (purpose: string, values: ReadonlyArray<string>) => {
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(config.auth.betterAuthSecret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    )

    const mac = await crypto.subtle.sign(
      'HMAC',
      key,
      encoder.encode(JSON.stringify([purpose, values])),
    )

    return btoa(String.fromCharCode(...new Uint8Array(mac)))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replace(/=+$/, '')
  }

  const otp = emailOTP({
    expiresIn,
    allowedAttempts: 3,
    rateLimit: { window: 60, max: 5 },
    storeOTP: {
      hash: async (code) => {
        const attempt = listeningAuthRequest.getStore()?.otp

        if (!attempt) throw restart()

        return digest('listening-otp-code', [attempt.generation, code])
      },
    },
    sendVerificationOTP: async ({ email, otp }, ctx) => {
      const attempt = listeningAuthRequest.getStore()?.otp

      if (!ctx || !attempt?.browserKey || !attempt.cookieName || attempt.email !== email)
        throw restart()
      await send(email, otp)
      ctx.setCookie(attempt.cookieName, attempt.browserKey, {
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
        maxAge: expiresIn,
      })
    },
  })

  return {
    ...otp,
    endpoints: {
      sendVerificationOTP: otp.endpoints.sendVerificationOTP,
      signInEmailOTP: otp.endpoints.signInEmailOTP,
    },
    hooks: {
      ...otp.hooks,
      before: [
        {
          matcher: (ctx) => ctx.path === emailOtpSend || ctx.path === listeningOtpSignIn,
          handler: createAuthMiddleware(async (ctx) => {
            const request = listeningAuthRequest.getStore()

            if (!request || ctx.headers?.get('origin') !== new URL(config.urls.frontend).origin)
              throw restart()

            const sending = ctx.path === emailOtpSend

            const input = sending
              ? Schema.decodeUnknownOption(Send)(ctx.body, { onExcessProperty: 'error' }).pipe(
                  Option.getOrThrowWith(restart),
                )
              : Schema.decodeUnknownOption(SignIn)(ctx.body, { onExcessProperty: 'error' }).pipe(
                  Option.getOrThrowWith(restart),
                )

            const params = await verifiedListeningQuery(
              input.oauth_query,
              ctx.context.secret,
              config,
            )

            const email = input.email.toLowerCase()
            const id = `listening-otp:${await digest('listening-otp-email', [email])}`
            const now = new Date()
            const signature = params.get('sig') ?? ''
            const cookieName = `__Host-gbfm-listening-otp-${(await digest('listening-otp-cookie', [signature])).slice(0, 24)}`
            const browser = ctx.getCookie(cookieName)
            const browserKey = browser ?? (sending ? crypto.randomUUID() : undefined)

            if (!browserKey) throw restart()

            const binding = await digest('listening-otp-binding', [
              params.get('client_id') ?? '',
              signature,
              browserKey,
              email,
            ])

            const identifier = `${id}:${binding}`

            if (sending) {
              const generation = crypto.randomUUID()
              const expiresAt = new Date(now.getTime() + expiresIn * 1000)

              const [created] = await db
                .insert(verification)
                .values({ id, identifier, value: generation, expiresAt, updatedAt: now })
                .onConflictDoUpdate({
                  target: verification.id,
                  set: { identifier, value: generation, expiresAt, updatedAt: now },
                  setWhere: sql`${verification.updatedAt} <= ${now.getTime() - 60_000}
                  and (${verification.identifier} = ${identifier} or ${verification.expiresAt} <= ${now.getTime()})`,
                })
                .returning({ id: verification.id })

              if (!created)
                throw new APIError('TOO_MANY_REQUESTS', {
                  message: 'Wait a minute before requesting another code',
                })

              request.otp = { email, generation, browserKey, cookieName }
            } else {
              const [attempt] = await db
                .select({ generation: verification.value })
                .from(verification)
                .where(
                  and(
                    eq(verification.id, id),
                    eq(verification.identifier, identifier),
                    gt(verification.expiresAt, now),
                  ),
                )
                .limit(1)

              if (!attempt) throw restart()
              request.otp = { generation: attempt.generation, email }

              if ('otp' in input)
                return {
                  context: {
                    body: {
                      email,
                      otp: input.otp,
                      name: 'Listener',
                      oauth_query: input.oauth_query,
                    },
                  },
                }
            }

            return undefined
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin
}
