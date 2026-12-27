import type { SQL } from 'drizzle-orm'
import { Schema } from 'effect'

import type {
  JsonValue,
  McpOperationStore,
  OperationKey,
  OperationOutcome,
} from '@/mcp/operations/store'

export const ReleaseOperationSummary = Schema.Struct({
  id: Schema.NonEmptyString,
  revision: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  state: Schema.Literals(['published', 'unpublished', 'deleted']),
})

export type ReleaseOperationSummary = typeof ReleaseOperationSummary.Type

export const ReleaseOperationAccess = Schema.Struct({
  actorId: Schema.String,
  targetId: Schema.String,
})

export type ReleaseOperationAccess = typeof ReleaseOperationAccess.Type

export interface ReleaseAuthoringOperationOptions {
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
  readonly verifyResultFits: (result: ReleaseOperationSummary) => boolean
}

export type ReleaseAuthoringTarget = { readonly id: string } | { readonly slug: string }
