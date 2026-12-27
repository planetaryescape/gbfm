import { inArray } from 'drizzle-orm'
import { Effect } from 'effect'

import { user } from '@/db/auth.schema'
import type { DatabaseClient } from '@/db/layer'
import { DatabaseError, ValidationError, getErrorMessage } from '@/errors'

export const validateCreatorUserIds = Effect.fn('CreatorCommand.validateUserIds')(function* (
  db: DatabaseClient,
  ids: ReadonlyArray<string> | undefined,
  message: string,
) {
  if (ids === undefined) return yield* Effect.void

  const unique = [...new Set(ids)]

  if (unique.length === 0) return yield* Effect.void

  const rows = yield* Effect.tryPromise({
    try: () => db.select({ id: user.id }).from(user).where(inArray(user.id, unique)),
    catch: (error) =>
      new DatabaseError({
        message: `Failed to validate creators: ${getErrorMessage(error)}`,
        operation: 'select',
        table: 'user',
      }),
  })

  if (rows.length !== unique.length) return yield* new ValidationError({ message })

  return yield* Effect.void
})
