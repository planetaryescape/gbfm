import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Schema } from 'effect'

import {
  CatalogueDeleteEntityId,
  CatalogueDeleteObserved,
  CatalogueDeleteRevision,
  CatalogueDeleteTarget,
} from '@/services/catalogue-delete/contracts'

export const catalogueDeleteScopes: ReadonlyArray<McpScope> = ['catalogue:read', 'catalogue:delete']

export const GetCatalogueEntityForEditInput = CatalogueDeleteTarget

export const GetCatalogueEntityForEditResult = CatalogueDeleteObserved

export const DeleteCatalogueEntityInput = Schema.Struct({
  entityId: CatalogueDeleteEntityId,
  requestId: Schema.String.check(Schema.isUUID(4)),
  expectedRevision: CatalogueDeleteRevision,
}).annotate({ parseOptions: { onExcessProperty: 'error' } })

export type DeleteCatalogueEntityInput = typeof DeleteCatalogueEntityInput.Type

export const DeleteCatalogueEntityResult = Schema.Struct({
  entityType: CatalogueDeleteTarget.fields.entityType,
  entityId: CatalogueDeleteEntityId,
  deleted: Schema.Literal(true),
  operationId: Schema.String,
  replayed: Schema.Boolean,
})

export type DeleteCatalogueEntityResult = typeof DeleteCatalogueEntityResult.Type
