import { Api } from '@gbfm/api/api'
import { Data, Effect, Match, Predicate, type Redacted, Schema } from 'effect'
import { HttpClient, HttpClientRequest, type HttpClientResponse } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { getHttpClient } from '@/api/client'
import { env } from '@/env'

export type AuthConnection = {
  readonly httpClient: HttpClient.HttpClient
  readonly baseUrl: string
}

export class AccountRequestFailed extends Data.TaggedError('AccountRequestFailed')<{
  readonly message: string
}> {}

const PASSWORD_RESET_PAGE = 'https://goosebumps.fm/auth/reset-password'

const messages = {
  expired: 'Your session expired. Sign in again.',
  rate: 'Too many attempts. Wait a minute and try again.',
  password: 'Use a password between 8 and 128 characters.',
  unknown: 'That did not go through. Check your connection and try again.',
} as const

const failed = (message: string) => new AccountRequestFailed({ message })

const AuthErrorBody = Schema.Struct({ code: Schema.String })

const authMessage = (status: number, code: string) =>
  status === 429
    ? messages.rate
    : Match.value(code).pipe(
        Match.when('INVALID_PASSWORD', () => 'Your current password is not right.'),
        Match.whenOr('PASSWORD_TOO_SHORT', 'PASSWORD_TOO_LONG', () => messages.password),
        Match.when(
          'CREDENTIAL_ACCOUNT_NOT_FOUND',
          () => 'This account has no password yet. Use "Forgot password?" when signing in.',
        ),
        Match.whenOr(
          'USERNAME_TOO_SHORT',
          'USERNAME_TOO_LONG',
          () => 'Use a username between 3 and 30 characters.',
        ),
        Match.when(
          'INVALID_USERNAME',
          () => 'Use only letters, numbers, dots and underscores in your username.',
        ),
        Match.orElse(() => (status === 401 ? messages.expired : messages.unknown)),
      )

const authFailure = (response: HttpClientResponse.HttpClientResponse) =>
  response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(AuthErrorBody)),
    Effect.map(({ code }) => code),
    Effect.orElseSucceed(() => ''),
    Effect.flatMap((code) => Effect.fail(failed(authMessage(response.status, code)))),
  )

const postAuth = Effect.fn('MobileAccount.postAuth')(
  function* (connection: AuthConnection, path: string, body: Readonly<Record<string, string>>) {
    const request = yield* HttpClientRequest.bodyJson(
      HttpClientRequest.post(`${connection.baseUrl}/auth/${path}`),
      body,
    )

    const response = yield* connection.httpClient.execute(request)

    return response.status >= 200 && response.status < 300 ? response : yield* authFailure(response)
  },
  Effect.mapError((error) =>
    error instanceof AccountRequestFailed ? error : failed(messages.unknown),
  ),
)

const requestFailure =
  (fallback: string) =>
  (error: { readonly _tag: string }): AccountRequestFailed =>
    error instanceof AccountRequestFailed
      ? error
      : failed(Predicate.isTagged(error, 'Unauthorized') ? messages.expired : fallback)

const userClient = (connection: AuthConnection) =>
  HttpApiClient.group(Api, {
    group: 'user',
    baseUrl: connection.baseUrl,
    httpClient: connection.httpClient,
  })

export const publicConnection = getHttpClient.pipe(
  Effect.map((httpClient): AuthConnection => ({ httpClient, baseUrl: env.EXPO_PUBLIC_API_URL })),
  Effect.mapError(() => failed(messages.unknown)),
)

export const signedInConnection = (token: Redacted.Redacted) =>
  publicConnection.pipe(
    Effect.map(({ httpClient, baseUrl }): AuthConnection => ({
      baseUrl,
      httpClient: HttpClient.mapRequest(httpClient, HttpClientRequest.bearerToken(token)),
    })),
  )

/** The server looks accounts up by lower-case email, so a mixed-case address could never sign in. */
export const normalizeEmail = (email: string) => email.trim().toLowerCase()

export const requestPasswordReset = (connection: AuthConnection, email: string) =>
  postAuth(connection, 'request-password-reset', {
    email: normalizeEmail(email),
    redirectTo: PASSWORD_RESET_PAGE,
  }).pipe(Effect.asVoid)

const UsernameAvailability = Schema.Struct({ available: Schema.Boolean })

const ensureUsernameAvailable = Effect.fn('MobileAccount.ensureUsernameAvailable')(function* (
  connection: AuthConnection,
  username: string,
) {
  const response = yield* postAuth(connection, 'is-username-available', { username })

  const { available } = yield* response.json.pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(UsernameAvailability)),
    Effect.mapError(() => failed(messages.unknown)),
  )

  if (!available) return yield* failed('That username is taken. Try another.')

  return undefined
})

export const loadProfile = Effect.fn('MobileAccount.loadProfile')(
  function* (connection: AuthConnection) {
    const user = yield* userClient(connection)

    return yield* user.getProfile()
  },
  Effect.mapError(requestFailure(messages.unknown)),
)

export type Profile = Effect.Success<ReturnType<typeof loadProfile>>

export type ProfileLink = Profile['socialLinks'][number]

export type ProfileChanges = {
  readonly username?: string
  readonly bio?: string
  readonly links?: ReadonlyArray<ProfileLink>
  readonly avatar?: Blob
}

const avatarForm = (
  avatar: Blob,
  fields: { readonly username?: string; readonly bio?: string },
) => {
  const form = new FormData()
  form.append('avatar', avatar)

  if (fields.username !== undefined) form.append('username', fields.username)

  if (fields.bio !== undefined) form.append('bio', fields.bio)

  return form
}

export const saveProfile = Effect.fn('MobileAccount.saveProfile')(
  function* (connection: AuthConnection, { links, avatar, ...fields }: ProfileChanges) {
    const user = yield* userClient(connection)

    if (fields.username !== undefined) yield* ensureUsernameAvailable(connection, fields.username)

    if (links) yield* user.replaceSocialLinks({ payload: links })

    if (avatar) return yield* user.updateProfile({ payload: avatarForm(avatar, fields) })

    if (fields.username === undefined && fields.bio === undefined) return null

    return yield* user.updateProfile({ payload: fields })
  },
  Effect.mapError(requestFailure('Some changes were not saved. Check them and try again.')),
)

export type SignInChanges = {
  readonly email?: string
  readonly password?: { readonly current: string; readonly next: string }
}

/** Two endpoints with no shared transaction, so a later failure must say what was already saved. */
export const saveSignInDetails = Effect.fn('MobileAccount.saveSignInDetails')(
  function* (connection: AuthConnection, changes: SignInChanges, onPasswordSaved: () => void) {
    if (changes.password) {
      yield* postAuth(connection, 'change-password', {
        currentPassword: changes.password.current,
        newPassword: changes.password.next,
      })
      yield* Effect.sync(onPasswordSaved)
    }

    if (changes.email === undefined) return null

    const user = yield* userClient(connection)

    return yield* user
      .updateProfile({ payload: { email: normalizeEmail(changes.email) } })
      .pipe(
        Effect.mapError((error) =>
          failed(
            [
              changes.password ? 'Your new password is saved.' : null,
              Predicate.isTagged(error, 'Unauthorized')
                ? messages.expired
                : 'Your email was not changed. Check the address, or try one that is not already in use.',
            ]
              .filter(Predicate.isNotNull)
              .join(' '),
          ),
        ),
      )
  },
  Effect.mapError(requestFailure(messages.unknown)),
)

export const loadEmailPreferences = Effect.fn('MobileAccount.loadEmailPreferences')(
  function* (connection: AuthConnection) {
    const user = yield* userClient(connection)

    return yield* user.getEmailPreferences()
  },
  Effect.mapError(requestFailure(messages.unknown)),
)

export type EmailPreferences = Effect.Success<ReturnType<typeof loadEmailPreferences>>

export type EmailChoice =
  | 'mixReleaseEnabled'
  | 'promotionalEnabled'
  | 'systemEnabled'
  | 'globalUnsubscribe'

export const saveEmailPreference = Effect.fn('MobileAccount.saveEmailPreference')(
  function* (connection: AuthConnection, choice: EmailChoice, enabled: boolean) {
    const user = yield* userClient(connection)

    return yield* user.updateEmailPreferences({ payload: { [choice]: enabled } })
  },
  Effect.mapError(requestFailure('That choice was not saved. Try again.')),
)
