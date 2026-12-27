import { Effect, Match, Result } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { HttpApiError } from 'effect/http-api'
import { expect, test } from 'vitest'

import {
  requestPasswordReset,
  saveEmailPreference,
  saveProfile,
  saveSignInDetails,
} from './account'

const profile = {
  id: 'fixture-user',
  name: 'Fixture Listener',
  email: 'new@example.test',
  emailVerified: true,
  image: null,
  username: 'fixture',
  bio: null,
  avatarUrl: null,
  verified: true,
  socialLinks: [],
}

const fixture = (respond: (path: string) => Response) => {
  const requests: Array<{ method: string; path: string; body: unknown }> = []

  const httpClient = HttpClient.make((request, url) =>
    Effect.sync(() => {
      const { body } = request
      requests.push({
        method: request.method,
        path: url.pathname,
        body: Match.value(body).pipe(
          Match.tag('Uint8Array', ({ body }) => JSON.parse(new TextDecoder().decode(body))),
          Match.tag('FormData', ({ formData }) => formData),
          Match.orElse(() => null),
        ),
      })

      return HttpClientResponse.fromWeb(request, respond(url.pathname))
    }),
  )

  return { requests, connection: { httpClient, baseUrl: 'https://fixture.test' } }
}

const message = <A>(result: Result.Result<A, { readonly message: string }>) =>
  Result.isFailure(result) ? result.failure.message : null

test('an email is saved in lower case, because sign-in looks it up that way', async () => {
  const { requests, connection } = fixture(() => Response.json(profile))
  await Effect.runPromise(
    saveSignInDetails(connection, { email: ' New@Example.Test ' }, () => undefined),
  )

  expect(requests).toEqual([
    { method: 'PATCH', path: '/api/user/profile', body: { email: 'new@example.test' } },
  ])
})

test('a password goes to the endpoint that changes it, with the current password', async () => {
  const { requests, connection } = fixture(() => Response.json({ token: null }))
  await Effect.runPromise(
    saveSignInDetails(
      connection,
      { password: { current: 'old-password', next: 'new-password' } },
      () => undefined,
    ),
  )

  expect(requests).toEqual([
    {
      method: 'POST',
      path: '/auth/change-password',
      body: { currentPassword: 'old-password', newPassword: 'new-password' },
    },
  ])
})

test('a wrong current password stops the save before the email changes', async () => {
  const { requests, connection } = fixture(() =>
    Response.json({ code: 'INVALID_PASSWORD' }, { status: 400 }),
  )

  let passwordSaved = false

  const result = await Effect.runPromise(
    saveSignInDetails(
      connection,
      { email: 'new@example.test', password: { current: 'wrong', next: 'new-password' } },
      () => {
        passwordSaved = true
      },
    ).pipe(Effect.result),
  )

  expect(message(result)).toBe('Your current password is not right.')
  expect(passwordSaved).toBe(false)
  expect(requests).toHaveLength(1)
})

test('a failed email change after a password change says the password was saved', async () => {
  const { connection } = fixture((path) =>
    path === '/auth/change-password'
      ? Response.json({ token: null })
      : new Response(null, { status: 500 }),
  )

  let passwordSaved = false

  const result = await Effect.runPromise(
    saveSignInDetails(
      connection,
      { email: 'taken@example.test', password: { current: 'old', next: 'new-password' } },
      () => {
        passwordSaved = true
      },
    ).pipe(Effect.result),
  )

  expect(passwordSaved).toBe(true)
  expect(message(result)).toMatch(/^Your new password is saved\. Your email was not changed\./)
})

test('a taken username is reported before anything is written', async () => {
  const { requests, connection } = fixture(() => Response.json({ available: false }))

  const result = await Effect.runPromise(
    saveProfile(connection, { username: 'taken', links: [] }).pipe(Effect.result),
  )

  expect(message(result)).toBe('That username is taken. Try another.')
  expect(requests.map(({ path }) => path)).toEqual(['/auth/is-username-available'])
})

test('changing only links leaves the profile record alone', async () => {
  const links = [{ platform: 'bandcamp' as const, url: 'https://a.bandcamp.com/', position: 0 }]
  const { requests, connection } = fixture(() => Response.json(links))
  await Effect.runPromise(saveProfile(connection, { links }))

  expect(requests).toEqual([{ method: 'PUT', path: '/api/user/profile/social-links', body: links }])
})

test('a new photo is uploaded with the cleared bio in one request', async () => {
  const { requests, connection } = fixture(() => Response.json(profile))
  const avatar = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' })
  await Effect.runPromise(saveProfile(connection, { avatar, bio: '' }))

  const body = requests[0]?.body
  expect(requests).toHaveLength(1)
  expect(body).toBeInstanceOf(FormData)

  if (!(body instanceof FormData)) return
  expect(body.get('avatar')).toBeInstanceOf(File)
  expect(body.get('bio')).toBe('')
  expect(body.has('username')).toBe(false)
})

test('a reset link always lands on the website page the server trusts', async () => {
  const { requests, connection } = fixture(() => Response.json({ status: true }))
  await Effect.runPromise(requestPasswordReset(connection, 'You@Example.Test'))

  expect(requests).toEqual([
    {
      method: 'POST',
      path: '/auth/request-password-reset',
      body: {
        email: 'you@example.test',
        redirectTo: 'https://goosebumps.fm/auth/reset-password',
      },
    },
  ])
})

test('an email choice sends only the switch that moved', async () => {
  const { requests, connection } = fixture(() =>
    Response.json({
      id: 'preferences',
      userId: 'fixture-user',
      mixReleaseEnabled: true,
      promotionalEnabled: false,
      systemEnabled: true,
      globalUnsubscribe: true,
      unsubscribeToken: null,
      createdAt: '2026-10-30T00:00:00Z',
      updatedAt: '2026-10-30T00:00:00Z',
    }),
  )

  await Effect.runPromise(saveEmailPreference(connection, 'globalUnsubscribe', true))
  expect(requests[0]?.body).toEqual({ globalUnsubscribe: true })
})

test('an expired session asks for a new sign-in', async () => {
  const { connection } = fixture(() =>
    Response.json(new HttpApiError.Unauthorized({}), { status: 401 }),
  )

  const result = await Effect.runPromise(
    saveEmailPreference(connection, 'systemEnabled', false).pipe(Effect.result),
  )

  expect(message(result)).toBe('Your session expired. Sign in again.')
})
