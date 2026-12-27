# Personal profile and preferences MCP

Thin MCP adapters over the existing `UserService` profile, social-link and
email-preference capabilities. The HTTP `user` handlers own these same service
calls; no new persistence or business-rule path is added.

## Tools

| Tool                          | Scope           | Behavior                                                                                                                                                                                                                     |
| ----------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get_my_profile`              | `profile:read`  | Own profile and ordered social links, with email and verification state. No password, session, token, role or ban data.                                                                                                      |
| `update_my_profile`           | `profile:write` | Update supplied `username`, `bio` and/or `image` on the actor's account through `UserService.updateUserProfile`. Supplied private image URLs pass through `makeMediaPublication` before saving; public copies are permanent. |
| `get_my_social_links`         | `profile:read`  | Own ordered social links only.                                                                                                                                                                                               |
| `replace_my_social_links`     | `profile:write` | Replace the actor's complete ordered link list through `UserService.replaceUserSocialLinks`. Bounds list length to 50 and requires unique positions.                                                                         |
| `get_my_email_preferences`    | `profile:read`  | Non-secret preference flags and timestamps. Never returns `unsubscribeToken` or row ownership fields.                                                                                                                        |
| `update_my_email_preferences` | `profile:write` | Update supplied flags through `UserService.updateUserEmailPreferences`; requires at least one flag.                                                                                                                          |

Every tool derives the owner from `McpActor`; there is no caller-supplied user
identifier. Inputs are strict Effect Schemas with explicit unknown-property
rejection. Updates are desired-state setters and do not require a requestId.

## New scopes required for central integration

Add these literals to `McpScope` in `packages/core/src/editorial-mcp.ts`:

- `profile:read`
- `profile:write`

Both are personal account scopes for any active, non-banned recognized account
(U); `canAuthorizeMcp`'s existing default rule already allows them for such
accounts. Add labels in `apps/www/src/features/connect/view.ts`:

- `profile:read`: `Read your own profile, social links and email notification preferences`
- `profile:write`: `Read and update your own profile, social links and email notification preferences`

Operator rollout still requires explicitly enabling the scopes in the
environment resource policy and obtaining fresh consent.

## Composition

Provide `ProfileMcpServiceLayer` and
`ProfileToolHandlersLayer.pipe(Layer.provide(ProfileMcpServiceLayer))` to
`makeMcpRoutes`. Service dependencies are `McpAuthorization`, `UserService`,
`ConfigService`, `ObjectStoreClient` and `EditorialMcpConfig`; the service layer
itself provides `McpAuthorizationLive`. All are already present in `AppLayer`.

## Remaining gaps and boundaries

- Email and password changes are intentionally not exposed. They are auth
  account-security actions, not profile MCP edits, and the JSON profile route's
  email path bypasses Better Auth's verification/session lifecycle.
- Avatar multipart mutation in `user.handlers.ts` is a binary upload path; MCP
  callers use `prepare_image_upload` from the uploads module and then pass the
  resulting URL to `update_my_profile` (which applies the authoritative media
  publication rule). No raw bytes travel through MCP.
- Admin bio/social-link editing of other users remains admin-only and is not
  exposed here because no approved admin-write profile scope exists.
- `UserService.updateUserProfile` maps unique-constraint failures to
  `DatabaseError`; a duplicate username currently surfaces as `unavailable`
  rather than `conflict` until the shared service distinguishes it.
- `UserService.updateUserProfile` also accepts raw username strings without
  invoking Better Auth's username-plugin validation or normalization; MCP
  mirrors the shared service/HTTP behavior. Auth-consistent username rules would
  be a shared service change, not an MCP-only policy.
- The service contains the central `profile:read`/`profile:write` literals, so
  full typecheck and real-OAuth consent tests depend on that central scope
  addition.
