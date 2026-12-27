- run `bun precommit` to validate your changes. this gives you typecheck, oxlint, and oxfmt
- work in the `prod` branch unless otherwise specified
- when changing the Effect UI WWW app, read `EFFECT-UI.md` and check the installed framework version before using upstream examples
- after mobile changes, build and install the verified latest version on the user's physical iPhone before calling the work done; simulator checks alone are not the handoff

## Agent skills

### Editorial and music notes

Use the `gbfm-editorial` skill when creating or editing editorial drafts, saving listening research, importing referenced records, converting music links to cards, or checking editorial previews. Resolve music into native GBFM catalog entities and reference their GBFM IDs. Do not substitute Spotify iframes for failed imports or count a blank player as a verified embed.

### Pull requests

Use the `pr-description` skill when creating or updating PR descriptions. For UI changes verified in a browser, use the `pr-screenshot-evidence` skill to embed real screenshots in a `Test evidence` section of the PR description. Keep screenshots out of git and use disposable fixtures without real user data or secrets.

### Issue tracker

Issues are tracked on GitHub. See `docs/agents/issue-tracker.md`.

### Triage labels

The standard five-role triage vocabulary. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context. See `docs/agents/domain.md`.

### Drizzle queries

Relational-query rules and the generated-SQL test strategy. See `docs/agents/drizzle-queries.md`.

### MCP development

For every feature or behavior change, assess its impact on MCP coverage before implementation and at handoff. Trace affected reads, mutations and lifecycle operations across HTTP, UI, services, jobs and scripts. Identify corresponding MCP tools or document the gap or intentional exclusion. Include coverage status and verification in the handoff. See the feature coverage checkpoint in `docs/agents/mcp-development.md`.

Own post-deploy policy, consent and tool-discovery verification without deleting working connections. See `docs/agents/mcp-development.md`.

Use `.agents/skills/mcp-capability-gaps/SKILL.md` whenever an MCP task lacks an intuitive operation or would require a less desirable fallback. Explain the user's scenario and propose the missing MCP capability before using a browser, direct API, CLI or database workaround. A gap is a proposal, not permission to build or deploy it.
