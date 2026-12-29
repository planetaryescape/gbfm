import { Effect, Exit, Redacted } from 'effect'
import { expect, test } from 'vitest'

import { requestPrivatePreviewGrant } from './privatePreviewNative'

const media = 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3'

test('decodes and validates the native grant response through shared policy', async () => {
  const native = {
    grant: async (generation: string, token: string) => {
      expect(generation).toBe('fixture-generation')
      expect(token).toBe('fixture-token')

      return JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: 10_000,
      })
    },
  }

  const result = await Effect.runPromise(
    requestPrivatePreviewGrant(
      native,
      'fixture-generation',
      Redacted.make('fixture-token'),
      media,
      1,
    ),
  )

  expect(result.sessionUrl).toBe('https://cdn.example.test/preview-session')
  expect(Redacted.value(result.grant)).toBe('fixture-grant')
})

test('rejects malformed or cross-origin native grant responses', async () => {
  for (const response of [
    'not-json',
    JSON.stringify({
      sessionUrl: 'https://other.example.test/preview-session',
      grant: 'fixture-grant',
      expiresAt: 10_000,
    }),
  ]) {
    const native = { grant: async () => response }

    const result = await Effect.runPromiseExit(
      requestPrivatePreviewGrant(
        native,
        'fixture-generation',
        Redacted.make('fixture-token'),
        media,
        1,
      ),
    )

    expect(Exit.isFailure(result)).toBe(true)
  }
})
