import { expect, test } from 'vitest'

import {
  AuthRateLimitStorageUnavailable,
  rethrowAuthRateLimitStorageError,
} from './auth-rate-limit-error'

test.each([
  'D1_ERROR: Network connection lost.',
  'D1_ERROR: D1 DB is overloaded. Requests queued for too long.',
  'D1_ERROR: D1 DB is overloaded. Too many requests queued.',
  'D1 DB reset because its code was updated.',
])('recognized D1 storage outage has a sanitized typed API error: %s', async (message) => {
  const failure = new Error('Synthetic private SQL, cookie, header and storage key', {
    cause: new Error(message),
  })

  const rejected = Promise.resolve().then(() => rethrowAuthRateLimitStorageError(failure))
  await expect(rejected).rejects.toBeInstanceOf(AuthRateLimitStorageUnavailable)
  await expect(rejected).rejects.toHaveProperty('statusCode', 503)
  await expect(rejected).rejects.toHaveProperty('body', {
    error: 'temporarily_unavailable',
    error_description: 'Authentication rate-limit storage is unavailable',
  })
  await expect(rejected).rejects.not.toHaveProperty('cause')
  const serialized = await rejected.catch((cause) => JSON.stringify(cause))
  expect(serialized).not.toContain('Synthetic private')
  expect(serialized).not.toContain(message)
})

test.each([
  new Error('D1_ERROR: no such table: rate_limit'),
  new Error('D1_TYPE_ERROR: unsupported value'),
  new Error('Synthetic programmer defect'),
  new TypeError('Network connection lost.'),
  new DOMException('Network connection lost.', 'AbortError'),
  new DOMException('Network connection lost.', 'TimeoutError'),
  new Error('D1_ERROR: Network connection lost.', {
    cause: new DOMException('Cancelled', 'AbortError'),
  }),
  new Error('D1_ERROR: Network connection lost.', {
    cause: new DOMException('Cancelled', 'TimeoutError'),
  }),
  new Error('D1_ERROR: Network connection lost. token=synthetic-private'),
  'D1_ERROR: Network connection lost.',
])('unrecognized failures, defects and cancellation retain their identity: %s', async (failure) => {
  await expect(
    Promise.resolve().then(() => rethrowAuthRateLimitStorageError(failure)),
  ).rejects.toBe(failure)
})

test('cyclic causes are bounded and do not become availability errors', async () => {
  const failure = new Error('D1_ERROR: Network connection lost.')
  failure.cause = failure

  await expect(
    Promise.resolve().then(() => rethrowAuthRateLimitStorageError(failure)),
  ).rejects.toBe(failure)
})
