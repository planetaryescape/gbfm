import { Schema } from 'effect'
import { HttpApiEndpoint, HttpApiGroup, HttpApiError } from 'effect/http-api'

import { AuthMiddleware } from './middleware/auth'

export const AppleMusicBrowserToken = Schema.Struct({
  token: Schema.NonEmptyString,
  expiresAt: Schema.Number,
})

export const AppleMusicGroup = HttpApiGroup.make('appleMusic').add(
  HttpApiEndpoint.post('browserToken', '/api/apple-music/token', {
    success: AppleMusicBrowserToken,
    error: [HttpApiError.Forbidden, HttpApiError.ServiceUnavailable],
  }).middleware(AuthMiddleware),
)
