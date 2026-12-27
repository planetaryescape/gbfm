import { Schema } from 'effect'

const ManualCreateEntityType = Schema.Literals(['artist', 'album', 'track', 'label'])

export const ManualCreateReference = Schema.Struct({
  entityType: ManualCreateEntityType,
  entityId: Schema.String.check(Schema.isUUID(4)),
})

export const MusicManualCreateReceipt = Schema.Struct({
  status: Schema.Literals(['applied', 'replayed']),
  operationId: Schema.String,
  createdAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  expiresAt: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  outcome: Schema.Struct({
    result: Schema.Struct({
      status: Schema.Literal('created'),
      reference: ManualCreateReference,
    }),
    revision: Schema.Literal(0),
    access: ManualCreateReference,
  }),
})

export const MusicManualCreateFailure = Schema.Struct({
  status: Schema.Literals([
    'conflict',
    'not_found',
    'expired',
    'access_denied',
    'invalid_input',
    'unavailable',
  ]),
})

export const MusicManualCreateResult = Schema.Struct({
  result: Schema.Union([MusicManualCreateReceipt, MusicManualCreateFailure]),
})
