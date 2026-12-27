# Featured mix selection MCP

Thin adapter over the existing `loadFeaturedMix` and `saveFeaturedMix` service
functions used by the admin HTTP routes. Selection stays admin-only; no admin
role or scope gate is weakened.

## Tools

| Tool               | Scope            | Behavior                                                                                                                                           |
| ------------------ | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_featured_mix` | `featured:read`  | Current stored selection, unavailable-selection title and published mix choices. No media, drafts, user rows or emails.                            |
| `set_featured_mix` | `featured:write` | Desired-state singleton replacement; `null` clears to automatic newest published mix. Rejects non-published/non-mix IDs through `saveFeaturedMix`. |

Both tools call `McpAuthorization.highTrust`, requiring the scope plus a live
admin account record. Existing `saveFeaturedMix` performs the atomic SQL upsert
and publication/type predicate. There is no MCP-only validation or table.

## New scopes required for central integration

Add to `McpScope` in `packages/core/src/editorial-mcp.ts`:

- `featured:read`
- `featured:write`

Add cases in `canAuthorizeMcp` requiring `account.role === 'admin'` for both,
matching `admin:read`. Add consent labels in
`apps/www/src/features/connect/view.ts`:

- `featured:read`: `Read the homepage featured mix selection (admin only)`
- `featured:write`: `Change the homepage featured mix selection (admin only)`

A resource-policy rollout and fresh consent are required before activation.

## Composition

Provide `FeaturedMcpServiceLayer` and
`FeaturedToolHandlersLayer.pipe(Layer.provide(FeaturedMcpServiceLayer))` to
`makeMcpRoutes`. Service dependencies are `Database`, `McpAuthorization`, and
`EditorialMcpConfig`; the service provides `McpAuthorizationLive`.

## Remaining gaps and boundaries

- The authoritative `featured_mix` table has no revision or CAS column, so
  concurrent `set_featured_mix` calls are last-write-wins. Adding optimistic
  concurrency would require a shared schema/service change, not MCP duplication.
- `get_featured_mix` returns all published mixes as the HTTP route does; if an
  oversized catalogue exceeds the 256 KiB response budget it fails explicitly
  rather than truncating. Pagination would require a shared service change.
- Only the stored singleton selection is exposed; featured selection is not a
  content-edit, publish or delete tool.
