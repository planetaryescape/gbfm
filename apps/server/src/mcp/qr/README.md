# QR PDF generation MCP

Thin adapters over `QRCodeService` plus the existing public/actor-aware
`AudioService` and `ShowService` lookups used by the QR HTTP routes.

## Tools

| Tool                        | Scope                              | Behavior                                                                                                                                                                                                                                                  |
| --------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `generate_mix_qr_pdf`       | `content:read`                     | Published mix only; missing/draft/non-mix returns `not_found`.                                                                                                                                                                                            |
| `generate_owned_mix_qr_pdf` | `creator:read` + `content:publish` | Own unpublished draft mix using existing actor visibility and ownership rules; other creators' drafts return `not_found`. Both scopes are required before any lookup or QR generation. Published mixes are rejected with guidance to use the public tool. |
| `generate_show_qr_pdf`      | `content:read`                     | Published show only through `ShowService.getBySlug`; draft shows return `not_found`.                                                                                                                                                                      |

Decision on private-output exposure: `content:publish` is retained as the
explicit publication-authority scope for the owned draft QR tool because the
existing generator exposes only slug, title and creator names in a public
cached PDF; it does not expose audio, body content, thumbnails, URLs or other
private fields. The tool description warns explicitly that the PDF is public,
that this does not publish the mix, and that public cache copies are permanent
while their lifetime remains governed by the existing QR cleanup. A read-only
`creator:read` grant never authorizes the tool, and no lookup or generation runs
before both scopes pass live account/role checks. If product policy later
requires a dedicated private-output capability, export public QR tools
separately and leave this tool unregistered; no such split is needed for the
current generator.

Results contain endpoint identity, target kind/slug and `{ url, cached }` only.
The response schema rejects URLs with embedded credentials, queries or fragments,
and all QR service errors are replaced with fixed typed failures so internal
worker addresses, storage keys, signatures or tokens never reach MCP output.
Cached PDF URLs are public and deterministic per slug/title/people; existing
`qr-cache-cleanup` retention still owns object expiry.

## Composition

Provide `QrMcpServiceLayer` and
`QrToolHandlersLayer.pipe(Layer.provide(QrMcpServiceLayer))` to
`makeMcpRoutes`. Service dependencies are `McpAuthorization`, `AudioService`,
`ShowService`, `QRCodeService` and `EditorialMcpConfig`; the service provides
`McpAuthorizationLive`. `AppLayer` supplies the services.

## Remaining gaps and boundaries

- Private/draft show QR generation is not exposed because the authoritative
  `getShowQRPdf` route and `ShowService.getBySlug` only read published shows.
  Supporting it needs a shared visibility/business decision and service path.
- PDF cache bytes are stored under a public CDN prefix and expire only through
  the existing scheduled cache cleanup; no credential or signed storage access
  is returned to callers.
- QR generation is annotated non-readonly because the first call can write a
  cached PDF object, even though repeated calls are deterministic.
