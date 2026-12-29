import { Api } from '@gbfm/api/api'
import { Clock, Effect, Redacted } from 'effect'
import { HttpServerRequest, HttpServerResponse } from 'effect/http'
import { HttpApiBuilder, HttpApiError } from 'effect/http-api'

import { browserOrigins } from '@/lib/browser-origins'
import { signAppleMusicDeveloperToken } from '@/services/apple-music-token'
import { ConfigService } from '@/services/config.service'

const lifetimeSeconds = 12 * 60 * 60

export const AppleMusicHandlersLive = HttpApiBuilder.group(Api, 'appleMusic', (handlers) =>
  handlers.handle('browserToken', () =>
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest
      const config = yield* ConfigService
      const origin = request.headers.origin

      const allowed =
        config.app.nodeEnv === 'production'
          ? [config.urls.frontend, 'https://goosebumps.fm', 'https://www.goosebumps.fm']
          : browserOrigins(config.urls.frontend)

      if (!origin || !allowed.includes(origin)) return yield* new HttpApiError.Forbidden()

      if (!config.appleMusic) return yield* new HttpApiError.ServiceUnavailable()

      const expiresAt = (yield* Clock.currentTimeMillis) + lifetimeSeconds * 1000

      const token = yield* signAppleMusicDeveloperToken(config.appleMusic, crypto.subtle, {
        origin,
        lifetimeSeconds,
      }).pipe(Effect.mapError(() => new HttpApiError.ServiceUnavailable()))

      return yield* HttpServerResponse.json(
        { token: Redacted.value(token), expiresAt },
        { headers: { 'cache-control': 'private, no-store', vary: 'Origin' } },
      ).pipe(Effect.orDie)
    }),
  ),
)
