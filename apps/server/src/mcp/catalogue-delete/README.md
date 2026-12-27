# Guarded catalogue deletion via MCP

This slice closes the admin MCP parity gap for deleting catalogue artists, albums,
tracks and labels. It is source-only: the toolkit, handlers and shared deletion
service are implemented and verified, while central registration, guide/resource
policy publication, deployment and permissions remain integration work outside this
module.

## Tool contract

All tools require a live admin account and the exact scope pair
`catalogue:read` + `catalogue:delete`. `catalogue:delete` is admin-only in core;
requiring `catalogue:read` matches the read-for-edit workflow and keeps a delete
grant from silently expanding read visibility. Existing tokens do not gain the
scope. The delete tools are destructive, idempotent, non-readonly and closed-world.

| Tool                        | Input                                                 | Success                                                                |
| --------------------------- | ----------------------------------------------------- | ---------------------------------------------------------------------- |
| `get_music_entity_for_edit` | `{entityType, entityId}` for artist/album/track/label | `{entityType, entityId, name, slug, revision}`                         |
| `delete_artist`             | `{entityId, requestId, expectedRevision}`             | `{entityType:"artist", entityId, deleted:true, operationId, replayed}` |
| `delete_album`              | `{entityId, requestId, expectedRevision}`             | same, `entityType:"album"`                                             |
| `delete_track`              | `{entityId, requestId, expectedRevision}`             | same, `entityType:"track"`                                             |
| `delete_label`              | `{entityId, requestId, expectedRevision}`             | same, `entityType:"label"`                                             |

`get_music_entity_for_edit` is read-only and returns the persisted revision from
the existing catalogue table as `revision`; callers supply that integer as
`expectedRevision`. It exposes no label content, actor IDs, links, provenance or
source leases. It never reserves a revision or writes a receipt.

`requestId` is a UUIDv4; `expectedRevision` is a safe nonnegative integer. The
delete operation identity is the shared durable receipt key plus operation
`delete_music_<entityType>`, target and normalized intent. An identical request
replays the original committed outcome for 24 hours after the target row is gone;
changed target or revision under the same key conflicts; a fresh key against an
absent target returns `not_found`. Revoked, expired, downgraded or substituted
authority is rejected before receipt disclosure and again in the SQL live guard
during the atomic batch. Conflicts and denied/failed preparations create no
receipt.

## Authoritative shared capability

`apps/server/src/services/catalogue-delete/` owns the domain deletion policy:

- `service.ts` exports `deleteCatalogueEntity(target, write)` using the existing
  `executeMusicWrite` / `MusicWriteRequest` same-DB durable receipt seam and live
  SQL authority. HTTP and MCP share one implementation and one operation/receipt
  format.
- `delete-statements.ts` exports the pure fenced batch builder
  `catalogueDeleteStatements`, the explicit blocking predicates
  `catalogueDeleteBlockingDependencies`, and `canonicalSourceDeleteFence`. It
  acquires the observed root revision with the physical attempt marker, fans out
  dependent revision/name updates, cleans owned relations and source rows, proves
  the physical winner with `attempt.assert(winner)` before target removal, and
  proves target/related absence in `assertApplied`.
- `read.ts` exports `observeCatalogueEntityForDelete`, the shared revision
  observation used by the MCP read-for-edit tool.
- `contracts.ts` holds the strict target/revision/observation schemas.

The MCP adapter in `apps/server/src/mcp/catalogue-delete/` only decodes wire
input, maps typed failures and presents results. It contains no deletion SQL.

## Ownership and dependency direction

This keeps GBFM's established app-local feature layout (the backpine reference is
an ownership guide, not a package split requirement): `apps/server/src/services/`
own domain contracts and live persistence capabilities, while
`apps/server/src/mcp/catalogue-delete/` is the transport adapter. The adapter
depends on the shared service; the service imports no MCP contract or transport
code. No new workspace package is introduced because the existing server already
owns catalogue services this way and the deletion slice needs no cross-app export.

## Dependency and cascade policy

Blocking dependents are explicit eligibility predicates, so referential
blockages return the typed `conflict` result instead of an unavailable storage
error, and the same request identity can succeed after the blocking fact is
removed:

| Target | Blocking dependency                 |
| ------ | ----------------------------------- |
| artist | `music_recording_credits.artist_id` |
| album  | `post_music_references.album_id`    |
| track  | `post_music_references.track_id`    |
| label  | `releases.labelId`                  |

Intentional schema-owned cleanup/effects are kept explicit and limited to the
target:

- Artist deletion fans out ordered `artistNames` on affected albums/tracks and
  increments affected label revisions. Cascades remove artist junctions, audio
  artist credits, label memberships and artist name aliases. Recording credits
  linked to the artist block deletion instead of being erased.
- Album deletion clears `albumId` on its tracks and increments their revisions,
  increments affected label revisions, and removes album junctions, label
  memberships and recording credits asserted for that album. Tracks, artists,
  labels and post references are never deleted.
- Track deletion removes track junctions and playlist memberships, increments
  affected playlist revisions, and removes recording credits asserted for that
  track. Albums, artists and playlists are never deleted.
- Label deletion removes label creators and cascades artist/album label
  affiliations while incrementing affected artist/album revisions. Releases,
  artists and albums are never deleted.
- Every target removes only its own `music_entity_links`, `entity_labels` rows
  (`musicLabel` for labels), and resolved canonical source identities for
  artist/album/track. Conflicting or unrelated rows are preserved. Labels keep
  the existing policy of not touching canonical source rows because canonical
  source writers do not own label identities. No storage objects are removed.

## Canonical source fence

`canonicalSourceDeleteFence(target)` restricts source cleanup to rows with
`state='resolved' AND entity_type=target.entityType AND entity_id=target.entityId`.
Active `resolving` claims and sources resolved to other targets are never deleted,
and their aliases remain. The target revision CAS plus physical attempt marker
serialize deletion with canonical writers: a canonical link/refresh commit that
lands first advances the revision and makes deletion conflict; one that lands
after deletion cannot recreate a link, alias or resolved identity because its
target guard is false. D1 executes the cleanup, fanout, assert and delete as one
atomic batch; any failure rolls back all domain rows and the receipt.

Recommended canonical-owner helper contract (Terra may own the SQL instead of
this module): export either

```ts
canonicalSourceDeleteFence(input: {
  readonly entityType: 'artist' | 'album' | 'track'
  readonly entityId: string
}): SQL // state='resolved' AND entity_type=... AND entity_id=...
```

or the equivalent single-statement builder

```ts
canonicalSourceDeleteStatements(input: {
  readonly target: { readonly entityType: 'artist' | 'album' | 'track'; readonly entityId: string }
  readonly receiptAndWinnerGuard: SQL
  readonly prepare: (statement: SQL) => D1PreparedStatement
}): ReadonlyArray<D1PreparedStatement>
```

The behavior pinned by `catalogue-delete.d1.test.ts` is the contract: only
resolved target-owned rows are deleted; resolving claims, foreign resolved
sources and their aliases remain; cleanup cascades aliases/conflicts only through
the deleted resolved identity; a concurrent canonical attach wins by revision
conflict and deletion retry cleans the new link/source; attach after deletion is
a no-op.

## Integration recipe

1. **Existing HTTP/music-entity paths.** Delegate `deleteMusicEntity` in
   `services/music-entity/delete-write.ts` to the shared service, e.g. replace
   its implementation with a deletion-specific wrapper/re-export:
   `deleteCatalogueEntity({entityType, entityId}, write)`. The function signature,
   `MusicWriteRequest` context, `delete_music_<type>` operation name and stored
   outcome shape are unchanged, so `deleteArtistEffect`/`deleteAlbumEffect`/
   `deleteTrackEffect`/`deleteLabelEffect`, `services/music-entity/index.ts`
   exports, HTTP handlers and API types keep working. No HTTP/API branch rewrite
   is required. This keeps every browser/session and MCP caller on one policy.
   If only `services/music-entity/index.ts` deletion exports are editable, point
   the four `MusicEntityService` delete methods there at the shared service as
   well, but the `delete-write.ts` delegation is preferred so direct service
   callers and existing write-intent tests cannot keep using duplicate SQL.
2. **Central MCP composition (parent-owned files).** Import
   `CatalogueDeleteToolkit` and `CatalogueDeleteHandlersLayer` from
   `@/mcp/catalogue-delete/toolkit`; add the toolkit to
   `composeMcpToolkits(...)` in `http/editorial-mcp.routes.ts`; merge
   `CatalogueDeleteHandlersLayer` into `EditorialMcpRoutesLive`'s handler layer.
   The handler layer needs the existing `Database` and `McpOperationStore` on the
   same D1 binding plus request-scoped `CommandAuthority`, which the route already
   provides. The guide catalogue is generated from registered toolkits; add the
   five tool/scope entries to registry expectations as appropriate.
3. **Permissions and activation.** Source support does not change production
   policy. An operator must separately approve `catalogue:delete` (and preserve
   `catalogue:read`) in the resource policy, deploy, refresh discovery and obtain
   fresh consent on the existing MCP connection. Read-only grants see none of
   this toolkit; `catalogue:delete` is admin-only.

## Verification

`catalogue-delete.d1.test.ts` (service) and the matching MCP protocol test run
on real migrated Miniflare D1:

- all four delete kinds: observed revision before, fanout and revision changes,
  link/entity-label/resolved-source cleanup, preserved unrelated and resolving
  source rows, original replay after deletion, changed-intent conflict, fresh-key
  not-found;
- explicit typed conflict for every blocking dependency, preserved facts, retry
  with the same intent after unlinking, and intentional album/track credit
  cleanup;
- revision race, authority revocation/expiry during preparation, physical delete
  failure and stolen physical winner all roll back domain rows, fanout, source
  cleanup and receipts;
- canonical source write race advances revision and conflicts; retry removes the
  new link/source; active resolving claims and foreign aliases survive; post-delete
  attach writes nothing;
- actual OAuth MCP protocol test covers tool discovery filtering, both scopes,
  admin enforcement, all four tools, replay/changed-intent/stale/missing, read-only
  denial, role downgrade and revoked token denial.

Not run here: full precommit/typecheck, central registry/guide/resource-policy
edits, staging, commit, deploy or production migration. Focused oxlint/oxfmt on
the new directories and both focused D1 suites passed.
