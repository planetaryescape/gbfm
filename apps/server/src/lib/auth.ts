import {
  buildListeningSignInEmail,
  buildNewUserNotificationEmail,
  buildPasswordResetEmail,
  buildWelcomeEmail,
  type EmailRenderError,
  type RenderedEmail,
} from '@gbfm/email/index'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { admin, bearer, username } from 'better-auth/plugins'
import { sql } from 'drizzle-orm'
import { Clock, Context, Effect, Layer } from 'effect'

import * as authSchema from '@/db/auth.schema'
import { EMAIL_NOTIFICATION_TYPES } from '@/db/email.schema'
import { Database, type DatabaseClient } from '@/db/layer'
import * as oauthSchema from '@/db/oauth.schema'
import { rethrowAuthRateLimitStorageError } from '@/lib/auth-rate-limit-error'
import { browserOrigins } from '@/lib/browser-origins'
import { editorialOAuthPlugins } from '@/lib/editorial-oauth'
import { editorialOAuthAdapter } from '@/lib/editorial-oauth-adapter'
import {
  getOrCreateEmailPreferencesByUserId,
  updateEmailPreferences,
} from '@/repositories/email-preferences.repository'
import { linkOrCreateSubscriberForUser } from '@/repositories/newsletter.repository'
import { ConfigService, type ConfigService as Config } from '@/services/config.service'
import {
  type DeliveryRequest,
  EmailDelivery,
  type EmailDeliveryError,
  type EmailDeliveryReceipt,
  type EmailDeliveryService,
} from '@/services/email-delivery.service'

import { ac, admin as adminRole, creator, editor, userRole } from './auth-permissions'
import {
  listeningAuthRequest,
  listeningOtpIdentifier,
  listeningOtpPlugin,
  listeningOtpSignIn,
} from './listening-room-onboarding'
import { createOAuthRequestCache } from './oauth-request-cache'

const makeAtomicDatabaseRateLimitStorage = (database: DatabaseClient) => ({
  consume: async (key: string, rule: { readonly window: number; readonly max: number }) => {
    const now = Date.now()
    const windowMs = rule.window * 1000
    const windowStart = now - windowMs

    const [row] = await database
      .insert(oauthSchema.rateLimit)
      .values({ id: crypto.randomUUID(), key, count: 1, lastRequest: now })
      .onConflictDoUpdate({
        target: oauthSchema.rateLimit.key,
        set: {
          count: sql<number>`case
            when ${oauthSchema.rateLimit.lastRequest} <= ${windowStart} then 1
            when ${oauthSchema.rateLimit.count} <= ${rule.max} then ${oauthSchema.rateLimit.count} + 1
            else ${oauthSchema.rateLimit.count}
          end`,
          lastRequest: sql<number>`case
            when ${oauthSchema.rateLimit.lastRequest} <= ${windowStart} then ${now}
            when ${oauthSchema.rateLimit.count} < ${rule.max} then ${now}
            else ${oauthSchema.rateLimit.lastRequest}
          end`,
        },
      })
      .returning({
        count: oauthSchema.rateLimit.count,
        lastRequest: oauthSchema.rateLimit.lastRequest,
      })
      .catch(rethrowAuthRateLimitStorageError)

    if (!row || row.count <= rule.max) return { allowed: true, retryAfter: null }

    return {
      allowed: false,
      retryAfter: Math.max(1, Math.ceil((row.lastRequest + windowMs - now) / 1000)),
    }
  },
})

const deliverBuiltEmail = (
  message: Effect.Effect<RenderedEmail, EmailRenderError>,
  request: Omit<DeliveryRequest, 'message'>,
  delivery: EmailDeliveryService,
): Effect.Effect<EmailDeliveryReceipt, EmailRenderError | EmailDeliveryError> =>
  Effect.gen(function* () {
    const rendered = yield* message

    return yield* delivery.deliver({ ...request, message: rendered })
  })

const makeAuth = (
  database: DatabaseClient,
  config: Config,
  delivery: EmailDeliveryService,
  nowIso: () => Promise<string>,
) => {
  const auth = betterAuth({
    database: editorialOAuthAdapter(
      drizzleAdapter(database, {
        provider: 'sqlite',
        schema: { ...authSchema, ...oauthSchema },
      }),
    ),
    advanced: {
      database: { joins: true },
      ipAddress: config.mcp ? { ipAddressHeaders: ['cf-connecting-ip'] } : undefined,
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: false,
      sendResetPassword: async ({ user, url }) => {
        await Effect.runPromise(
          deliverBuiltEmail(
            buildPasswordResetEmail({ to: user.email, resetUrl: url, expiresIn: '1 hour' }),
            { emailType: EMAIL_NOTIFICATION_TYPES.TRANSACTIONAL, userId: user.id },
            delivery,
          ),
        )
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, token }) => {
        const callbackURL = `${config.urls.frontend}/auth/verify-email?verified=1`
        const verificationUrl = `${config.urls.frontend}/auth/verify-email?token=${encodeURIComponent(token)}&callbackURL=${encodeURIComponent(callbackURL)}`

        await Effect.runPromise(
          deliverBuiltEmail(
            buildWelcomeEmail({
              to: user.email,
              username: user.name,
              verificationUrl,
            }),
            {
              emailType: EMAIL_NOTIFICATION_TYPES.TRANSACTIONAL,
              userId: user.id,
              recipientName: user.name,
            },
            delivery,
          ),
        )
      },
    },
    user: {
      additionalFields: {
        signupOrigin: { type: 'string', input: false, returned: false },
      },
    },
    verification: {
      storeIdentifier: {
        default: 'plain',
        overrides: { 'sign-in-otp-': { hash: listeningOtpIdentifier } },
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (createdUser, ctx) => {
            if (ctx?.path !== listeningOtpSignIn) return undefined
            const attempt = listeningAuthRequest.getStore()?.otp

            if (!attempt || createdUser.email !== attempt.email)
              throw new APIError('BAD_REQUEST', { message: 'Start the connection again' })

            return { data: { ...createdUser, signupOrigin: 'listening_reminder' } }
          },
          after: async (createdUser) => {
            if (createdUser.signupOrigin === 'listening_reminder') return

            try {
              const { previouslyUnsubscribed } = await linkOrCreateSubscriberForUser(
                { userId: createdUser.id, email: createdUser.email, name: createdUser.name },
                database,
              )

              await getOrCreateEmailPreferencesByUserId(createdUser.id, database)

              if (previouslyUnsubscribed) {
                await updateEmailPreferences(
                  createdUser.id,
                  {
                    globalUnsubscribe: true,
                    mixReleaseEnabled: false,
                    promotionalEnabled: false,
                    systemEnabled: false,
                  },
                  database,
                )
              }
            } catch {
              await Effect.runPromise(
                Effect.logError('[Auth] Failed to link newsletter subscription on signup', {
                  userId: createdUser.id,
                }),
              )
            }

            await Effect.runPromise(
              deliverBuiltEmail(
                buildNewUserNotificationEmail({
                  to: config.adminEmail,
                  name: createdUser.name,
                  email: createdUser.email,
                  timestamp: await nowIso(),
                }),
                {
                  emailType: EMAIL_NOTIFICATION_TYPES.SYSTEM,
                  userId: createdUser.id,
                  recipientName: createdUser.name,
                },
                delivery,
              ),
            ).catch(() =>
              Effect.runPromise(
                Effect.logError('[Auth] Failed to deliver new-user admin notification'),
              ),
            )
          },
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      // Revocation and role changes must take effect on the next authenticated request.
      cookieCache: { enabled: false },
    },
    trustedOrigins: browserOrigins(config.urls.frontend),
    secret: config.auth.betterAuthSecret,
    baseURL: config.mcp?.issuer ?? config.auth.betterAuthUrl,
    basePath: '/auth',
    rateLimit: config.mcp
      ? {
          enabled: true,
          storage: 'database',
          customStorage: makeAtomicDatabaseRateLimitStorage(database),
          // Skip D1 rate-limit writes on read-only session/client lookups and HMAC-signed OAuth continuations.
          customRules: {
            '/get-session': false,
            '/oauth2/public-client-prelogin': false,
            '/oauth2/continue': false,
            '/oauth2/consent': false,
          },
        }
      : undefined,
    plugins: [
      bearer(),
      username({
        displayUsernameNormalization: (displayUsername) => displayUsername.toLowerCase(),
      }),
      admin({ ac, roles: { admin: adminRole, editor, creator, user: userRole } }),
      ...(config.mcp
        ? [
            listeningOtpPlugin(config, database, async (email, code) => {
              await Effect.runPromise(
                deliverBuiltEmail(
                  buildListeningSignInEmail({ to: email, code }),
                  {
                    emailType: EMAIL_NOTIFICATION_TYPES.TRANSACTIONAL,
                  },
                  delivery,
                ),
              ).catch(() => {
                throw new APIError('SERVICE_UNAVAILABLE', {
                  message: 'Sign-in email is temporarily unavailable',
                })
              })
            }),
          ]
        : []),
      ...editorialOAuthPlugins(config, database),
    ],
  })

  return {
    ...auth,
    handler: (request: Request) =>
      listeningAuthRequest.run({ cache: createOAuthRequestCache() }, () => auth.handler(request)),
  }
}

export class Auth extends Context.Service<Auth, ReturnType<typeof makeAuth>>()('Auth') {}

const makeAuthLive = (awaitContext: boolean) =>
  Layer.effect(
    Auth,
    Effect.gen(function* () {
      const database = yield* Database
      const config = yield* ConfigService
      const delivery = yield* EmailDelivery
      const clock = yield* Clock.Clock

      const auth = Auth.of(
        makeAuth(database, config, delivery, () =>
          Effect.runPromiseWith(Context.make(Clock.Clock, clock))(clock.currentTimeMillis).then(
            (milliseconds) => new Date(milliseconds).toISOString(),
          ),
        ),
      )

      if (awaitContext) yield* Effect.promise(() => auth.$context)

      return auth
    }),
  )

export const AuthLive = makeAuthLive(false)

export const AuthReadyLive = makeAuthLive(true)

export type AuthSession = ReturnType<typeof makeAuth>['$Infer']['Session']
