import type { SQL } from 'drizzle-orm'
import { Schema } from 'effect'

import type {
  JsonValue,
  McpOperationStore,
  OperationKey,
  OperationOutcome,
} from '@/mcp/operations/store'

export const CreatorOperationSummary = Schema.Struct({
  id: Schema.NonEmptyString,
  slug: Schema.NonEmptyString,
  title: Schema.String,
  draft: Schema.Boolean,
  revision: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
})

export type CreatorOperationSummary = typeof CreatorOperationSummary.Type

export const CreatorOperationAccess = Schema.Struct({
  actorId: Schema.String,
  targetId: Schema.String,
})

export type CreatorOperationAccess = typeof CreatorOperationAccess.Type

export interface CreatorAuthoringOperationOptions {
  readonly store: McpOperationStore['Service']
  readonly key: OperationKey
  readonly normalizedInput: JsonValue
  readonly now: number
  readonly authorize: (
    outcome?: OperationOutcome,
  ) => Promise<
    | { readonly allowed: true; readonly role: string; readonly liveGuard: SQL }
    | { readonly allowed: false }
  >
  readonly verifyResultFits: (result: CreatorOperationSummary) => boolean
}

export type CreatorAuthoringTarget = { readonly id: string } | { readonly slug: string }
