---
name: mcp-capability-gaps
description: Handle missing or unexpectedly limited GBFM MCP capabilities. Use during any MCP task when an intuitive operation is absent, an existing tool excludes the target, or progress would otherwise require a browser, direct API, CLI, database edit or duplicate resource. Describe the user scenario and propose the missing capability before falling back.
---

# MCP capability gaps

## Check the actual gap

1. Search the connected tool catalog and read the exact input contract and limitations.
2. Distinguish missing functionality from failed deployment, stale discovery, missing scopes, expired credentials, policy restrictions and provider outages. Follow `docs/agents/mcp-development.md` for the latter cases.
3. Inspect the existing service and caller-facing workflow when needed. Do not claim a capability exists because a related tool or backend route exists.

## Propose the capability first

Tell the user:

- The scenario they are trying to complete and why the operation is intuitive.
- The exact missing operation or restriction, with the observed evidence.
- The smallest useful MCP addition and the inputs, result and safety checks it needs.
- Why that addition is better than the available workaround.
- Whether it needs code, deployment, policy changes or fresh consent.

For example: publishing a tweet is available, but correcting its album cards at the same URL is not. Propose an owner-only tweet-edit tool with the observed version, a stable retry identity and no publication or thread changes, rather than silently switching to the browser or publishing a duplicate.

Ask for approval before implementing the addition or using a less desirable fallback, unless the user has already explicitly authorized that work. An unavailable MCP operation does not authorize direct API calls, browser automation, credential extraction, ad hoc database writes or replacement resources.

## Finish approved work

- Reuse the existing domain services, authorization and retry conventions.
- Preserve the original resource identity, unrelated content and working connection.
- Validate ownership, stale versions, retries and the real caller-facing tool contract.
- Complete deployment, policy, consent and discovery checks separately.
- Verify the capability on the actual connection, then resume the user's original task.
- Report what remains blocked. Do not call a workaround the completed feature.

Read repository-relative references from the repository root. This skill does not grant authority to publish, deploy, expand permissions or change production data.
