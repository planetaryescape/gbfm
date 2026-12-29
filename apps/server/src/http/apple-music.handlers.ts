import { Api } from '@gbfm/api/api'
import { AuthSession } from '@gbfm/api/middleware/auth'
import { Clock, Effect, Redacted } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'
import { HttpApiBuilder, HttpApiError } from 'effect/http-api'

import { browserOrigins } from '@/lib/browser-origins'
import { signAppleMusicDeveloperToken } from '@/services/apple-music-token'
import { ConfigService } from '@/services/config.service'

const lifetimeSeconds = 12 * 60 * 60

export const makeAppleMusicHandlers = (subtle: Pick<SubtleCrypto, 'importKey' | 'sign'>) =>
  HttpApiBuilder.group(Api, 'appleMusic', (handlers) =>
    handlers.handle('browserToken', () =>
      Effect.gen(function* () {
        const { user } = yield* AuthSession

        if (user.role !== 'admin') return yield* new HttpApiError.Forbidden()

        const request = yield* HttpServerRequest.HttpServerRequest
        const config = yield* ConfigService
        const origin = request.headers.origin

        const allowed =
          config.app.nodeEnv === 'production'
            ? [config.urls.frontend, 'https://goosebumps.fm', 'https://www.goosebumps.fm']
            : browserOrigins(config.urls.frontend)

        const local = origin ? URL.parse(origin) : null

        const developmentOrigin =
          config.app.nodeEnv !== 'production' &&
          local !== null &&
          local.origin === origin &&
          ['http:', 'https:'].includes(local.protocol) &&
          ['localhost', '127.0.0.1', '[::1]'].includes(local.hostname)

        if (!origin || (!allowed.includes(origin) && !developmentOrigin))
          return yield* new HttpApiError.Forbidden()

        if (!config.appleMusic) return yield* new HttpApiError.ServiceUnavailable()

        const expiresAt = (yield* Clock.currentTimeMillis) + lifetimeSeconds * 1000

        const token = yield* signAppleMusicDeveloperToken(config.appleMusic, subtle, {
          origin,
          lifetimeSeconds,
        }).pipe(
          Effect.tapError((error) =>
            Effect.logWarning('Apple Music browser token signing failed').pipe(
              Effect.annotateLogs({ provider: 'apple_music', failure: error.message }),
            ),
          ),
          Effect.mapError(() => new HttpApiError.ServiceUnavailable()),
        )

        return yield* HttpServerResponse.json(
          { token: Redacted.value(token), expiresAt },
          { headers: { 'cache-control': 'private, no-store', vary: 'Origin' } },
        ).pipe(Effect.orDie)
      }),
    ),
  )

export const AppleMusicHandlersLive = makeAppleMusicHandlers(crypto.subtle)
