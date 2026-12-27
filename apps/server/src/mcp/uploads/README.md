# Generic private uploads MCP

Thin MCP adapter over the authoritative shared `UploadService`
(`services/upload.service.ts`), which owns generic upload orchestration for both
the HTTP `upload` group and MCP. The shared service reuses
`services/upload-policy.ts`, `S3Service` and `UploadAssetService`; it is now the
single source for key generation, ownership checks, size limits, multipart part
verification, completion reconciliation and lifecycle tracking.

## Tools

| Tool                          | Scope           | Behavior                                                                                                                                                                           |
| ----------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `prepare_image_upload`        | `assets:upload` | Private create-only image PUT URL, 5 minute expiry, maximum 10 MiB, random owned key; records a pending `upload_assets` row.                                                       |
| `init_audio_multipart_upload` | `assets:upload` | Private multipart audio initiation, maximum 200 MiB, 8 MiB chunks; records a pending `upload_assets` row with upload id.                                                           |
| `presign_multipart_part`      | `assets:upload` | Presigns one 15 minute part URL after ownership and expected-size/chunk validation.                                                                                                |
| `complete_multipart_upload`   | `assets:upload` | Verifies object size/metadata or uploaded part count, contiguous sizes and ETags; completes, handles lost-completion metadata reconciliation, and marks the upload asset uploaded. |
| `abort_multipart_upload`      | `assets:upload` | Aborts only an owned, expected-size upload; no publication or content write.                                                                                                       |
| `get_multipart_upload_status` | `assets:upload` | Lists parts and ETags for an owned, expected-size upload.                                                                                                                          |

All tools use the existing `assets:upload` scope and creator-class account
admission. They derive the owner from `McpActor`; no tool accepts an owner or
arbitrary storage key. Lifecycle bookkeeping uses `UploadAssetService` with the
existing best-effort log-and-continue behavior, preserving pending/uploaded
state and `expiresAt` for the existing cleanup design; no new cleanup job is
added here.

## Composition

Provide `UploadsMcpServiceLayer` and
`UploadsToolHandlersLayer.pipe(Layer.provide(UploadsMcpServiceLayer))` to
`makeMcpRoutes`. The service layer provides `UploadServiceLayer` and
`McpAuthorizationLive`; its remaining dependencies are `ConfigService`,
`S3Service`, `UploadAssetService`, `Database` and `EditorialMcpConfig`, all
present in `AppLayer`. HTTP provider wiring wraps `UploadHandlersLive` with
`UploadServiceLayer` without changing HTTP API signatures.

## Boundaries and remaining gaps

- `previewMedia` is intentionally excluded: it mints a signed preview grant and
  is a credential-bearing read path, not an upload mutation.
- Generic uploads only stage private bytes. Attaching them to content remains
  the job of the destination's authorized tool/service; the existing draft/post/
  mix upload tools keep their stronger receipt-bound flows.
- The `upload_assets` cleanup job described as future work in
  `upload-asset.service.ts` still does not exist; the shared capability preserves
  its staging metadata but cannot add or run maintenance outside this ownership.
- Binary bytes never travel through MCP; clients PUT directly to the returned
  signed URL.
