import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import { FeaturedMixSelection, FeaturedMixSettingsResult, SetFeaturedMixResult } from './contracts'
import { FeaturedMcpService } from './service'

export const FeaturedToolkit = Toolkit.make(
  Tool.make('get_featured_mix', {
    description:
      'Read the current homepage featured-mix selection, unavailable selection title if its mix is no longer published, and published mix choices. Requires featured:read and a current admin role. Returns only id/title metadata, never private drafts, media URLs or admin user data. If the choice list exceeds the bounded response budget it returns unavailable rather than truncating. Read only and safe to retry.',
    parameters: Tool.EmptyParams,
    success: FeaturedMixSettingsResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['featured:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('set_featured_mix', {
    description:
      'Atomically replace the homepage featured-mix selection with one published mix id, or null for automatic newest published mix. Requires featured:write and a current admin role. Rejects missing, draft, track or non-mix ids without changing the current selection. WARNING: immediately changes the public homepage; idempotent desired-state retries are safe, while concurrent writers use existing table semantics (last write wins). Never publishes, edits or deletes mix content.',
    parameters: FeaturedMixSelection,
    success: SetFeaturedMixResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['featured:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const FeaturedToolHandlersLayer = FeaturedToolkit.toLayer(
  Effect.map(FeaturedMcpService, (service) => ({
    get_featured_mix: service.getFeaturedMix,
    set_featured_mix: service.setFeaturedMix,
  })),
)
