# Admin newsletter MCP

## Contract

| Tool | Explicit scope | Result |
| --- | --- | --- |
| `get_newsletter_subscriber` | `newsletter:read` | Supplied normalized email and current status only |
| `subscribe_to_newsletter` | `newsletter:write` | Same status, whether this attempt created a row, and `emailDelivery: "not_requested"` |
| `unsubscribe_from_newsletter` | `newsletter:write` | Same status, whether this attempt newly marked the row unsubscribed, and `emailDelivery: "not_requested"` |

Both scopes require a current, unbanned admin at OAuth consent, discovery and
execution. Neither `admin:read` nor listener `subscriptions:*` grants newsletter
access. Read and write are independent permissions. There is no list, prefix
search, bulk operation, account lookup or token retrieval. Unsubscribe operates
by supplied email and never exposes or accepts unsubscribe tokens.
Results include the standard MCP endpoint identity so clients can distinguish
local, preview and production connections.

Each call accepts exactly one email, trims whitespace and lowercases it.
Commands reject extra fields. Subscription requires `consentConfirmed: true`:
the person must explicitly agree to receive the newsletter, and the admin must
explicitly request the action. Knowing an email or holding an OAuth grant is not
recipient consent. The caller must retain any needed consent evidence outside
this tool; this is not a consent-evidence archive.

Status precedence is `suppressed`, `unsubscribed`, `subscribed`, then
`not_subscribed`. Suppression means a locally recorded provider suppression,
bounce or complaint. It does not claim to inspect the provider's suppression
list. Opt-outs include newsletter unsubscribe state and matching or linked
account global/promotional preferences. These checks never modify preferences,
clear suppression evidence or reactivate an existing subscriber.

## Writes and retries

One guarded D1 `INSERT ... SELECT ... ON CONFLICT DO NOTHING` checks opt-outs and
known suppressions at the write seam. The normalized email is the durable unique
identity. Existing rows, including timestamps, source, tokens and unsubscribe
state, are immutable through this tool. A new matching account is linked by
email, and the source is fixed to `admin_mcp`.

No welcome email, admin notification, provider request or detached work is
performed, including on a first successful insert. Public signup retains its
existing Turnstile, welcome and admin notification behavior without changes.
Later normal newsletter delivery remains subject to its existing delivery and
provider rules. This command records membership, not successful delivery.

The shared `NewsletterUnsubscribeService` capability performs the guarded
`unsubscribedAt` update only when the subscriber row is still active, preserving
the first timestamp across concurrent and repeated calls. HTTP selects by
unsubscribe token and MCP selects by normalized email. When the row is linked to
an account, it applies the existing `globalUnsubscribe` opt-out; a failed
preference write leaves the subscriber opt-out persisted and a retry repairs
preferences without moving the timestamp. HTTP sends its first-transition admin
notification at the handler edge only; MCP sends none. The capability never
creates subscriber rows, edits preferences for unlinked addresses, sends email,
returns unsubscribe tokens or reactivates anything. `changed` reports whether
this attempt transitioned the subscriber row; status remains the current observed
precedence, so a suppressed subscriber can report `changed: true` with status
`suppressed`. Invalid or excess fields fail without mutation.

Concurrent/repeated calls cannot create multiple canonical rows or send
duplicate messages. `created` describes this attempt, not a saved replay receipt.
If acknowledgement is lost, use the read scope to inspect current status before
retrying the same normalized email. Never use another address or clear an
opt-out to force success. A subscription after a later opt-out remains blocked.
The follow-up status read is current observation, not a transactional snapshot
of the insert, so `created: true` can coexist with a later blocked status.

Newsletter service database budget, excluding OAuth protocol verification:
one live authorization read plus one fixed-size
status query for a read; one authorization read, one guarded insert and one
status query for a write. Results are at most one row. Query predicates target
existing email/user ID indexes; no table, index or migration is added. Canonical email
storage follows the existing public signup and account normalization contract.

## Rollout, separately authorized

This PR does not deploy, modify live policy, change a client configuration, grant
consent or send production email.

After review and deployment are authorized:

1. Inspect the intended resource policy with `mcp-resource-policy.ts`. Add only
   the approved `newsletter:read` and/or `newsletter:write` scopes through its
   version-checked plan/apply flow, preserving unrelated scopes.
2. Keep the existing connection, client registration, credentials and URL. Request
   only the needed additions. Do not grant write just to perform a lookup.
3. Use the existing connection's secure reauthorization UI for fresh admin
   consent. Refreshing an old token cannot expand permissions. Compare actual
   requested and granted scopes; never approve consent on the user's behalf.
4. Refresh discovery and verify the intended read tool with an authorized email
   lookup. No disposable production subscription or live email is needed.
5. Report deployment, policy, consent and discovery separately. An unperformed
   step is a pending handoff, not a completed integration.

Disable access by removing the new scopes through the version-checked policy
flow or revoking the affected grant. Do not delete subscriber data as rollback.

## Verification

`newsletter.d1.test.ts` and `newsletter-unsubscribe.d1.test.ts` use migrated
disposable Miniflare D1 and real service/HTTP seams. They cover role/scope
isolation, discovery, cached calls, bans and revocation, strict consent/input
parsing, normalization, concurrent deduplication, unchanged retry rows, both
email/token selectors, guarded unsubscribe idempotence, typed failure and
preference-failure retries, opt-outs, suppression history, redacted responses,
no delivery logs and fail-closed storage loss.
