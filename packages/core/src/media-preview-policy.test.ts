import { Effect, Exit, Redacted } from 'effect'
import { expect, test } from 'vitest'

import { previewRefreshDelay, validatePreviewSession } from './media-preview-policy'

const media = 'https://cdn.example.test/user-content/private/owner/audio/fixture.wav'

const response = {
  sessionUrl: 'https://cdn.example.test/preview-session',
  grant: 'fixture-grant',
  expiresAt: 301_000,
}

test('validates the exact preview origin and exposes its grant only as redacted data', async () => {
  const result = await Effect.runPromise(validatePreviewSession(media, response, 1_000))

  expect(result.sessionUrl).toBe(response.sessionUrl)
  expect(Redacted.value(result.grant)).toBe('fixture-grant')
  expect(previewRefreshDelay(result.expiresAt, 1_000)).toBe(120_000)
})

test('rejects redirected, credentialed, expired, and nonprivate preview targets', async () => {
  const cases = [
    { media, response: { ...response, sessionUrl: 'https://other.example.test/preview-session' } },
    { media, response: { ...response, sessionUrl: `${response.sessionUrl}?next=1` } },
    { media, response: { ...response, sessionUrl: 'https://u@cdn.example.test/preview-session' } },
    { media, response: { ...response, expiresAt: 1_000 } },
    { media: 'https://cdn.example.test/public.wav', response },
  ]

  for (const candidate of cases) {
    const result = await Effect.runPromiseExit(
      validatePreviewSession(candidate.media, candidate.response, 1_000),
    )

    expect(Exit.isFailure(result)).toBe(true)
  }
})
