# Editorial authoring MCP transport

`EditorialAuthoringToolkit` adds the missing authored post mutations without
changing existing post body tools or creating new scopes:

| Tool | Scopes | Behavior |
| --- | --- | --- |
| `set_published_editorial_tags` | `posts:read`, `creator:write` | Replaces up to 20 tags on an owned published editorial; preserves body, title, slug, description, music, coauthors, artwork, type and publication state. |
| `set_editorial_coauthors` | `posts:read`, `creator:write` | Replaces up to 50 unique existing user coauthors on an owned editorial, draft or published while retaining the acting author; preserves all other fields and state. Self-removal or ownership transfer rejects with `invalid_input` after ownership/version checks and before any write or receipt. |
| `set_micro_music` | `posts:read`, `micros:publish` | Replaces the primary canonical public album/track/playlist association on an owned micro, or clears it with both fields null; preserves all other fields and state. |

Every mutation requires `get_post`'s `expectedVersion` and a UUIDv4 `requestId`.
The service reuses the shared editorial snapshot/version projection and read/replay
helpers, the shipped `editorial_operations` receipt ledger, live OAuth command
authority, `buildGuardedPostUpdate` full-snapshot CAS and ownership fence,
destination coauthor user validation, and canonical music target resolution plus
the atomic `draftMusicTargetsGuard`. Inputs are strict and accept no artwork,
body, slug, type, publication-state or raw media URL bypass fields.

Editorial targets follow the existing `loadOwnedEditorialPost` classification:
any non-micro post type, including legacy null-type editorial rows, is editorial.
Micro music targets require the `micro` type.

Destination coauthors are validated for user existence only, matching existing
HTTP and audio/show `validateCreatorUserIds` behavior; acting account role, ban
and live grant enforcement remains authoritative through `CommandAuthority` and
the batch eligible-account predicate.

Ownership is checked for writes and replay. Admin role alone does not bypass post
ownership or expose private unowned drafts, matching existing MCP post reads.
Replies replay the original result for 24 hours after current authorization and
ownership checks; changed payloads conflict, stale versions conflict, expiry
never writes, and revocation rolls back the entire post/relations/receipt batch.

## Parent integration recipe

For production registration, use the full toolkit:

```ts
import {
  EditorialAuthoringHandlersLive,
  EditorialAuthoringToolkit,
} from '@/mcp/editorial-authoring/toolkit'
```

`EditorialAuthoringToolkit` contains all three tools, including the safe
`set_editorial_coauthors` boundary, and `EditorialAuthoringHandlersLive` provides
its service and MCP authorization layer. Existing route composition supplies the
shared `Database`, `EditorialMcpConfig`, `McpOperationStore` (for unrelated
operation families), object store and per-request `CommandAuthority` services.

`set_editorial_coauthors` may add or remove other coauthors but requires the
acting author's user ID to remain in the replacement `creatorIds`. Self-removal
or ownership transfer is rejected with a clear typed `invalid_input` error after
current ownership and expected-version checks, before any membership, post
revision, or receipt write. The metadata-only subset exports remain available,
but parent production registration uses the full toolkit. Do not add the
compatibility combined `CreatorToolkit`; these wire names are distinct.
