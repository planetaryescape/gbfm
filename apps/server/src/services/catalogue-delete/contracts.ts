import { Schema } from 'effect'

export const CatalogueDeleteEntityType = Schema.Literals(['artist', 'album', 'track', 'label'])

export type CatalogueDeleteEntityType = typeof CatalogueDeleteEntityType.Type

export const CatalogueDeleteEntityId = Schema.NonEmptyString.check(
  Schema.isMaxLength(200),
  Schema.makeFilter((value) => value.trim() === value && value.length > 0),
)

export type CatalogueDeleteEntityId = typeof CatalogueDeleteEntityId.Type

export const CatalogueDeleteRevision = Schema.Int.check(
  Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
)

export type CatalogueDeleteRevision = typeof CatalogueDeleteRevision.Type

export const CatalogueDeleteTarget = Schema.Struct({
  entityType: CatalogueDeleteEntityType,
  entityId: CatalogueDeleteEntityId,
}).annotate({ parseOptions: { onExcessProperty: 'error' } })

export type CatalogueDeleteTarget = typeof CatalogueDeleteTarget.Type

export const CatalogueDeleteObserved = Schema.Struct({
  ...CatalogueDeleteTarget.fields,
  name: Schema.String,
  slug: Schema.String,
  revision: CatalogueDeleteRevision,
}).annotate({ parseOptions: { onExcessProperty: 'error' } })

export type CatalogueDeleteObserved = typeof CatalogueDeleteObserved.Type
