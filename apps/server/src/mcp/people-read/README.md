# Public people and co-author MCP reads

Thin MCP adapters over bounded additions to the existing `UserService` and
`ProfileService` read paths. Public people data uses `content:read`; authenticated
co-author lookup uses `creator:read` and is still gated by the live account role.

## Tools

| Tool | Scope | Behavior |
| --- | --- | --- |
| `list_public_djs` | `content:read` | Bounded public DJ directory combining active unbanned user DJs with published artist-DJ profiles. Uses the existing publication and ownership predicates; excludes drafts, banned users, duplicate slug identities and non-DJ artists. Ordered by mix count, name, kind and ID with limit/offset and `hasMore`. |
| `search_creators` | `creator:read` | Bounded active-account search by literal display-name or username substring for co-author selection; `%` and `_` are ordinary characters. Returns only `userId`, `displayName`, `username` and public `image`; excludes banned accounts and never returns email, role, ban or session data. Ordered display name, username, user ID with limit/offset and `hasMore`. |
| `get_public_profile_details` | `content:read` | Curated public profile with identity, image, bio, at most the first 50 valid ordered social links and bounded public mixes, shows, editorials and micro posts. Preserves user-first lookup, banned denial and published artist-DJ fallback. Draft content and draft-show IDs/thumbnails are excluded. Each content list has its own `hasMore` flag and shares the requested limit/offset; `hasMore.socialLinks` explicitly reports truncation past 50 links. |

The existing identity-only `get_public_profile` in `content-read` is unchanged.
`get_public_profile_details` is the distinct hydrated profile read.

## Bounds and privacy

- `list_public_djs` and `search_creators`: default 20, maximum 50, offset 0 to
  10000. `get_public_profile_details`: default 10 per content list, maximum 25,
  offset 0 to 10000.
- Query input is 1 to 100 characters and cannot be blank. Search is a literal
  case-insensitive substring match, not a SQL wildcard pattern. Usernames are
  bounded. Detailed profile reads filter social links to supported platforms in
  SQL before a 51-row bound, then project the first 50 valid links with explicit
  `hasMore.socialLinks` truncation state. Legacy public profile reads keep their
  previous unbounded query and filtering behavior.
- Outputs are limited to JSON metadata and fail `unavailable` above 256 KiB
  rather than truncating.
- Banned accounts are excluded from directory and search and denied for profile
  lookup. User and artist ID namespaces remain distinct through `kind`.
- Only public content summaries are returned. Bodies, raw media URLs, email,
  passwords, tokens, roles and ban/session data never enter the projection.
- All operations are read-only; no provider calls, writes or playback occur.

## Composition

Provide `PeopleReadHandlersLive.pipe(Layer.provide(PeopleReadServiceLayer))` to
`makeMcpRoutes`, and include `PeopleReadToolkit` in `composeMcpToolkits`.

Service dependencies are `UserService`, `ProfileService`, `Database`,
`EditorialMcpConfig`, and `McpAuthorization`; `PeopleReadServiceLayer` provides
`McpAuthorizationLive`. The production `UserServiceLayer` and
`ProfileServiceLayer` already supply the bounded methods.
