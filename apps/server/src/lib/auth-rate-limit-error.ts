import { APIError } from 'better-auth/api'

const transientD1Messages = new Set([
  'D1 DB reset because its code was updated.',
  'Internal error while starting up D1 DB storage caused object to be reset.',
  'Network connection lost.',
  'Replica disconnected from primary.',
  'Internal error in D1 DB storage caused object to be reset.',
  'Cannot resolve D1 DB due to transient issue on remote node.',
  'D1 DB storage operation exceeded timeout which caused object to be reset.',
  'D1 DB is overloaded. Requests queued for too long.',
  'D1 DB is overloaded. Too many requests queued.',
  'D1 DB is overloaded. Too many resources consumed within a 10 second window',
])

export class AuthRateLimitStorageUnavailable extends APIError {
  readonly _tag = 'AuthRateLimitStorageUnavailable'

  constructor() {
    super(
      'SERVICE_UNAVAILABLE',
      {
        error: 'temporarily_unavailable',
        error_description: 'Authentication rate-limit storage is unavailable',
      },
      { 'cache-control': 'no-store', pragma: 'no-cache' },
    )
  }
}

export const rethrowAuthRateLimitStorageError = (cause: unknown): never => {
  const seen = new Set<Error>()
  let current = cause
  let transient = false

  while (current instanceof Error) {
    if (
      current.name === 'AbortError' ||
      current.name === 'TimeoutError' ||
      current instanceof TypeError ||
      current instanceof SyntaxError ||
      current instanceof ReferenceError ||
      seen.has(current) ||
      seen.size >= 8
    )
      throw cause

    seen.add(current)

    if (transientD1Messages.has(current.message.replace(/^D1_ERROR: /, ''))) transient = true
    current = current.cause
  }

  if (transient) throw new AuthRateLimitStorageUnavailable()
  throw cause
}
