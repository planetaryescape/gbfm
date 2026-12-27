# Editorial OAuth browser checks

Run from `apps/www`:

```sh
NODE_USE_SYSTEM_CA=1 bun run e2e:mcp
```

The suite uses the existing Portless HTTPS proxy and trusted local CA. It starts an isolated, migrated Miniflare D1 fixture and Vite on dedicated ports 3194 and 5194. No production credentials, accounts or data are used. The reserved routes are `https://gbfm-oauth-onboarding.localhost` and `https://gbfm-oauth-onboarding-api.localhost`; do not run another copy concurrently.

The website and authorization server have separate hostnames and host-only cookies. Tests deliberately authenticate on the website while leaving the API host signed out. Do not collapse those hosts into one origin or disable TLS verification to make the suite pass.

Alchemy supplies the website's `EDITORIAL_OAUTH_ISSUER` binding from the configured API URL, or the shared local frontend issuer in Alchemy development. The dedicated browser configuration supplies the fixture issuer explicitly. Signed-out cancellation fails closed when it is missing or invalid; signed-in cancellation uses the provider's consent-denial endpoint. The pinned provider supports query responses only, and the signed-out fallback rejects other response modes.

Desktop and tablet use Chromium. The phone viewport uses WebKit. Checks cover:

- Contextual sign-in, wrong-password recovery and keyboard navigation.
- Existing website sessions, including old sign-in continuation URLs.
- Provider-required fresh authentication with `prompt=login` and `max_age=0`.
- Account switching and recovery from an ineligible listener account.
- Signed-in and signed-out cancellation with the original state and no authorization code.
- Invalid signed requests and responsive layout overflow.
- Approval, PKCE token exchange and actual read-only MCP tool discovery.

To capture disposable login and consent screenshots outside git, set `MCP_EVIDENCE_DIR` to an existing absolute directory. Traces and video are disabled because authorization URLs and form submissions contain transient credentials. Do not use real accounts in these fixtures or publish browser state.

The connection screen intentionally keeps the normal password-reset flow separate: after recovery, users are told to start a new connection from their app. It does not put short-lived OAuth queries into reset emails or imply that a newly created listener account has editorial permissions.

## Refresh storage failure checks

From `apps/server`, run:

```sh
bun run test:unit src/lib/auth-rate-limit-error.test.ts
bun run test:d1 src/http/oauth-refresh-eval.d1.test.ts src/lib/editorial-oauth.d1.test.ts
```

These checks use disposable credentials and migrated local Miniflare D1. They inject a documented transient D1 error at the rate-limit storage seam, verify an OAuth `503 temporarily_unavailable` response with no-store headers and CORS, and record sanitized stage diagnostics through the logger seam. Token rows remain unchanged during the failed request; retrying the original refresh token after storage recovery succeeds. There is no automatic retry or rate-limit bypass.

The injected failure is a resilience scenario, not proof of the cause of the December 27 production refresh incident. Missing-table errors, unrecognized failures and cancellation are not reclassified as transient storage outages. The allowlist follows [Cloudflare's documented D1 errors](https://developers.cloudflare.com/d1/observability/debug-d1/).
