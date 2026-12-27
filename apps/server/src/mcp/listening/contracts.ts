import {
  ListeningCollection,
  ListeningVersion,
  SavedMix,
  SaveMixesInput as ListeningSaveMixesPayload,
} from '@gbfm/api/listening'
import { Schema } from 'effect'

export { ListeningVersion } from '@gbfm/api/listening'

/** Owner-only pages never accept an owner ID or disclose global totals. */
export const ListeningPageInput = Schema.Struct({
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
  offset: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))),
})

const pagination = Schema.Struct({ limit: Schema.Int, offset: Schema.Int, hasMore: Schema.Boolean })

const id = Schema.NonEmptyString.check(Schema.isMaxLength(200))

export const SavedMixWithVersion = Schema.Struct({ ...SavedMix.fields, version: ListeningVersion })

export const CollectionWithVersion = Schema.Struct({
  ...ListeningCollection.fields,
  version: ListeningVersion,
})

/** Private notes are returned only with listening:read authority. */
export const SavedMixPage = Schema.Struct({
  mixes: Schema.Array(SavedMixWithVersion),
  pagination,
})

/** Collection metadata excludes membership counts and other owners' records. */
export const CollectionPage = Schema.Struct({
  collections: Schema.Array(CollectionWithVersion),
  pagination,
})

export const GetSavedMixInput = Schema.Struct({ mixId: id })

export const GetCollectionInput = Schema.Struct({ collectionId: id })

export const CollectionMixesInput = Schema.Struct({
  collectionId: id,
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
  offset: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10_000 }))),
})

export const SavedMixDetailResult = Schema.Struct({ mix: SavedMixWithVersion })

export const CollectionDetailResult = Schema.Struct({ collection: CollectionWithVersion })

export const CollectionMixesResult = Schema.Struct({
  collection: CollectionWithVersion,
  mixes: Schema.Array(SavedMixWithVersion),
  pagination,
})

const requestId = Schema.String.check(Schema.isUUID(4))

const expectedVersion = ListeningVersion

/** Receipts retain only stable identity/version, never private text or publication controls. */
export const SavedMixCommandResult = Schema.Struct({ mixId: id, version: ListeningVersion })

export const CollectionCommandResult = Schema.Struct({
  collectionId: id,
  version: ListeningVersion,
})

export const SavedMixDeletedResult = Schema.Struct({
  mixId: id,
  version: ListeningVersion,
  deleted: Schema.Literal(true),
})

export const CollectionDeletedResult = Schema.Struct({
  collectionId: id,
  version: ListeningVersion,
  deleted: Schema.Literal(true),
})

const title = Schema.NonEmptyString.check(
  Schema.isMaxLength(300),
  Schema.makeFilter((value) => value.trim().length > 0),
)

/** Save privately through durable receipts; never accepts publication. */
export const SaveMixInput = Schema.Struct({
  requestId,
  url: Schema.NonEmptyString.check(Schema.isMaxLength(2048)),
  title,
})

/** Same 1-200 item bulk shape as HTTP POST /api/listening/mixes plus one retry identity. */
export const SaveMixesInput = Schema.Struct({
  requestId,
  items: ListeningSaveMixesPayload.fields.items,
})

export const SavedMixesCommandResult = Schema.Struct({
  accepted: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
  unique: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
  duplicates: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 199 })),
})

/** Notes edit cannot replace title, status or publication state. */
export const UpdateListeningNotesInput = Schema.Struct({
  requestId,
  mixId: id,
  expectedVersion,
  notes: Schema.String.check(Schema.isMaxLength(20_000)),
})

/** Title edit cannot replace notes, status or publication state. */
export const UpdateListeningTitleInput = Schema.Struct({
  requestId,
  mixId: id,
  expectedVersion,
  title,
})

/** Status edit cannot overwrite notes, title or publication state. */
export const SetListeningStatusInput = Schema.Struct({
  requestId,
  mixId: id,
  expectedVersion,
  status: SavedMix.fields.status,
})

/** Explicit publication transition; requires listening:publish authority. */
export const SetListeningPublishedInput = Schema.Struct({
  requestId,
  mixId: id,
  expectedVersion,
  published: Schema.Boolean,
})

/** New collections are private, with no publication parameter. */
export const CreateCollectionInput = Schema.Struct({
  requestId,
  title,
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2000))),
})

/** A collection edit needs an atomic collection revision check. */
export const UpdateCollectionInput = Schema.Struct({
  requestId,
  collectionId: id,
  expectedVersion,
  title: Schema.optionalKey(title),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2000))),
}).check(Schema.makeFilter((input) => input.title !== undefined || input.description !== undefined))

/** Explicit collection publication transition; requires listening:publish authority. */
export const SetCollectionPublishedInput = Schema.Struct({
  requestId,
  collectionId: id,
  expectedVersion,
  published: Schema.Boolean,
})

/** Desired membership, both targets owned, guarded by collection revision. */
export const SetCollectionMembershipInput = Schema.Struct({
  requestId,
  collectionId: id,
  mixId: id,
  expectedVersion,
  included: Schema.Boolean,
})

export const DeleteSavedMixInput = Schema.Struct({
  requestId,
  mixId: id,
  expectedVersion,
})

export const DeleteCollectionInput = Schema.Struct({
  requestId,
  collectionId: id,
  expectedVersion,
})
