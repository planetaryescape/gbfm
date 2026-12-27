import { Cause, Effect } from 'effect'

import { apiRequest } from '../api'

export const optionalPageRequest = (request: Request, path: string) =>
  Effect.tryPromise({
    try: () => apiRequest(request, path, { method: 'GET' }),
    catch: (cause) => new Cause.UnknownError(cause, 'An error occurred in Effect.tryPromise'),
  }).pipe(Effect.orElseSucceed(() => null))
