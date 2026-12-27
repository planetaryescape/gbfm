# Release authoring through MCP

## Surface

`ReleaseEditToolkit` and `ReleaseEditHandlersLive` expose release creation, edit
reads, metadata/content edits, publication, unpublication, deletion and checked
staged artwork replacement.

| Tool                            | Scopes                              | Authority and behavior                                                                                                                                     |
| ------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `create_release`                | `creator:write`                     | Creates an unpublished release draft (revision 0) for a label you manage or as an admin; canonical content, label ownership, slug uniqueness and replay.   |
| `get_release_for_edit`          | `creator:read`                      | Reads a draft or published release by id or slug for its label creator or an admin, including revision, content, tags, links, label and artwork.           |
| `update_release_metadata`       | `creator:read`, `creator:write`     | Revision-CAS update of title, description, slug, content, tags, labelId, releaseDate and streamingLinks; validates destination label ownership and slug.  |
| `publish_release`               | `creator:write`, `content:publish`  | Draft-only publication; rewrites private artwork and content images to permanent public copies and repairs missing copies on identical retry.              |
| `unpublish_release`             | `creator:write`, `content:publish`  | Published-only return to draft; preserves permanent public media copies and does not delete storage bytes.                                               |
| `delete_release`                | `creator:write`, `content:delete`   | Revision-CAS deletion of the release and its owned entity label links; no label or storage deletion and no implicit dependent cascade.                     |
| `prepare_release_artwork_upload`| `creator:write`, `assets:upload`    | Creates an owned private create-only image PUT receipt with size, MD5 and receipt metadata; identical retries reuse the original deadline and object.      |
| `replace_release_artwork`       | `creator:write`, `assets:upload`    | Revision-CAS cover replacement using the exact staged preparation input; verifies ownership, stored object size and receipt, attaches the upload asset in the same batch and publishes copies for live releases. |

All mutations require a UUIDv4 requestId and an observed persisted revision where
applicable. They use the shared durable MCP operation store for same-batch
receipts and replay, live OAuth authority and current label ownership. Changed
payloads and stale revisions conflict. Raw artwork URLs are rejected.

## Persistence

`0100_release_command_revisions.sql` adds `revision` and `last_operation_id` to
`releases` with the same safe integer and winning-marker checks used by creator
content. Existing release rows start at revision 0 with no invented historical
attempt. Legacy HTTP release updates advance the revision and marker so MCP CAS
cannot overwrite a later browser or PAT save. The migration filename is in
`src/test/migrate-d1.ts`; production migration activation remains separately
approved.

## Integration recipe

In the parent-owned MCP composition:

1. Import `ReleaseEditToolkit` and `ReleaseEditHandlersLive` from
   `@/mcp/release-edit/toolkit`.
2. Add `ReleaseEditToolkit` to `composeMcpToolkits(...)`.
3. Add `ReleaseEditHandlersLive` to the handlers layer composition.
4. Supply the existing shared services required by the live layer: `Database`,
   `ConfigService`, `ObjectStoreClient`, `McpOperationStore`, `ReleaseService`,
   `EditorialMcpConfig` and per-request `CommandAuthority`.

No new scope names are introduced. Existing grants are not expanded.
