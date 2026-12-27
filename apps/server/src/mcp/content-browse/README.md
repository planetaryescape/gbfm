# Content browse reads

## Surface

`ContentBrowseToolkit` and `ContentBrowseHandlersLive` add bounded read-only
management listings and public browse reads without changing existing
`mcp/content-read` tools.

| Tool                    | Scope          | Behavior                                                                                                                                                         |
| ----------------------- | -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `list_managed_editorials` | `creator:read` | Own published and draft editorial posts, or all for an admin, through `PostService.getAllForEdit`. Safe metadata only; bounded pagination, optional draft and query. |
| `list_managed_mixes`      | `creator:read` | Own published and draft mixes, or all for an admin, through `AudioService.getByTypeForEdit`. Safe metadata only; bounded pagination, optional tag and sorting.       |
| `list_managed_shows`      | `creator:read` | Own published and draft shows, or all for an admin, through `ShowService.getAllForEdit`. Safe metadata only; bounded pagination.                                    |
| `list_public_shows`       | `content:read` | Published show list through `ShowService.getAll`; public metadata and review URL only.                                                                           |
| `list_public_audio`       | `content:read` | Published audio browse through `AudioService.getByType`; defaults to mix, optional type and tag; metadata only.                                                  |
| `list_public_collections` | `content:read` | Published listening collection list through the shared bounded `publicListeningCollectionsPage` read; metadata only, no memberships or notes.                         |
| `get_public_release`      | `content:read` | Published release metadata by slug through `ReleaseService.getBySlug`; preserves draft and parent-label publication privacy, no body or artwork URLs.           |

Management listings project safe metadata only. They omit post bodies, compiled
and rich content, audio URLs, artwork URLs, upload metadata, and creator, host or
artist graphs. Public reads return only public metadata and review links. All
lists default to 20, accept 1 to 50 with offset 0 to 10000, and return explicit
pagination. Results exceeding the MCP response byte ceiling fail as unavailable
rather than truncating.

## Visibility

Management listings delegate ownership and admin scope to the existing author
services. Public shows and audio delegate to the existing anonymous public
service methods. Public listening collections query the existing visibility
predicate (`listening_collections.published = true`) and project no members or
notes. Public releases delegate to `ReleaseService.getBySlug`, preserving the
published release and parent label publication-time predicate.

## Composition

Provide `ContentBrowseHandlersLive` to the MCP route composition. It supplies
`ContentBrowseServiceLayer` and requires the existing `McpAuthorization`,
`PostService`, `AudioService`, `ShowService`, `ReleaseService`, `Database` and
`EditorialMcpConfig` services. No schema, migration, OAuth scope, policy or
mutation changes are needed.
