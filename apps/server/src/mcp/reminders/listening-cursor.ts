import type { OAuthGrantId } from '@gbfm/core/editorial-mcp'
import { Effect, Result, Schema } from 'effect'
import { Base64Url } from 'effect/encoding'

import { McpToolError } from '@/mcp/contracts'

import { type ListListeningRemindersInput, ReminderUtcInstant } from './contracts'

const Cursor = Schema.fromJsonString(
  Schema.Struct({ id: Schema.NonEmptyString, reminderDate: ReminderUtcInstant }),
)

const invalid = () =>
  new McpToolError({ code: 'invalid_input', message: 'Invalid listening reminder cursor.' })

export const listeningReminderCursor = (
  grantId: OAuthGrantId,
  clientId: string,
  ownerId: string,
  view: typeof ListListeningRemindersInput.Type.view,
) => {
  const encoder = new TextEncoder()

  const signedBytes = (position: string) =>
    encoder.encode(JSON.stringify(['listening-reminders-v1', ownerId, clientId, view, position]))

  const key = Effect.tryPromise({
    try: () =>
      crypto.subtle.importKey(
        'raw',
        encoder.encode(grantId),
        { name: 'HMAC', hash: 'SHA-256' },
        false,
        ['sign', 'verify'],
      ),
    catch: () =>
      new McpToolError({ code: 'unavailable', message: 'Listening reminder paging unavailable.' }),
  })

  return {
    encode: Effect.fn('ListeningReminderCursor.encode')(function* (position: typeof Cursor.Type) {
      const encoded = Base64Url.encode(JSON.stringify(position))
      const signingKey = yield* key

      const signature = yield* Effect.tryPromise({
        try: () => crypto.subtle.sign('HMAC', signingKey, signedBytes(encoded)),
        catch: () =>
          new McpToolError({
            code: 'unavailable',
            message: 'Listening reminder paging unavailable.',
          }),
      })

      return `${encoded}.${Base64Url.encode(new Uint8Array(signature))}`
    }),
    decode: Effect.fn('ListeningReminderCursor.decode')(function* (raw: string) {
      const [encoded, signature, extra] = raw.split('.')

      if (!encoded || !signature || extra !== undefined) return yield* invalid()

      const proof = Base64Url.decode(signature)
      const position = Base64Url.decodeString(encoded)

      if (Result.isFailure(proof) || Result.isFailure(position)) return yield* invalid()
      const signingKey = yield* key

      const verified = yield* Effect.tryPromise({
        try: () =>
          crypto.subtle.verify(
            'HMAC',
            signingKey,
            Uint8Array.from(proof.success),
            signedBytes(encoded),
          ),
        catch: invalid,
      })

      if (!verified) return yield* invalid()

      return yield* Schema.decodeUnknownEffect(Cursor)(position.success).pipe(
        Effect.mapError(invalid),
      )
    }),
  }
}
