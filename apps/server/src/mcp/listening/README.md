# L1 #536: private listening

Command follow-up based on P1 PR #575 at `6410b0958f920edeff317c860e8b167b970b6aca`,
including shared receipt 0016 and domain revision migrations 0017–0019.
The reviewed read-only PR #560 remains unchanged at `628a6cde9fce9ab44f265e1737a5a016574ea07b`.
Integration owner: P1. This lane does not compose the production registry,
change OAuth/consent, or activate production scopes.

## Capability mapping

| Selected capability | Input -> output | Permission | Delivery |
| --- | --- | --- | --- |
| `list_saved_mixes` | `ListeningPageInput` -> `SavedMixPage` | `listening:read` | Implemented, no side effects |
| `list_collections` | `ListeningPageInput` -> `CollectionPage` | `listening:read` | Implemented, no side effects |
| `get_saved_mix` | `GetSavedMixInput` -> `SavedMixDetailResult` | `listening:read` | Owned detail; missing and foreign IDs return `not_found` |
| `get_collection` | `GetCollectionInput` -> `CollectionDetailResult` | `listening:read` | Owned detail; missing and foreign IDs return `not_found` |
| `list_collection_mixes` | `CollectionMixesInput` -> `CollectionMixesResult` | `listening:read` | Owned collection members; bounded pagination |
| `save_mix` | `SaveMixInput` -> original command result | read + write | Private create, duplicate preserves state |
| `save_mixes` | `SaveMixesInput` -> original batch receipt | read + write | Bounded 1-200 private saves; canonical first occurrence wins, duplicates preserve state |
| `update_listening_notes` | `UpdateListeningNotesInput` -> original command result | read + write | Owned mix revision CAS; published edits share visibility |
| `update_listening_title` | `UpdateListeningTitleInput` -> original command result | read + write | Owned mix revision CAS; published edits share visibility |
| `set_listening_status` | `SetListeningStatusInput` -> original command result | read + write | Owned mix revision CAS |
| `set_listening_published` | `SetListeningPublishedInput` -> original command result | read + write + `listening:publish` | Explicit mix visibility transition |
| `delete_saved_mix` | `DeleteSavedMixInput` -> `SavedMixDeletedResult` | read + write + `listening:delete` | Owned delete with collection revision fanout and membership cascade |
| `create_collection` | `CreateCollectionInput` -> original command result | read + write | Private create |
| `update_collection` | `UpdateCollectionInput` -> original command result | read + write | Owned collection CAS; published metadata edits allowed |
| `set_collection_published` | `SetCollectionPublishedInput` -> original command result | read + write + `listening:publish` | Explicit collection visibility transition |
| `set_collection_membership` | `SetCollectionMembershipInput` -> original command result | read + write | Both targets owned; collection CAS |
| `delete_collection` | `DeleteCollectionInput` -> `CollectionDeletedResult` | read + write + `listening:delete` | Owned delete with membership cascade; never deletes mixes |

Command results are minimal `SavedMixCommandResult` / `CollectionCommandResult`
identity and version objects; deletion results add `deleted: true` and retain the
observed version. They never store notes, titles or descriptions.
All commands require `listening:read` and `listening:write`. Publication
transitions additionally require `listening:publish`; deletion requires the
separate `listening:delete` destructive consent. A publish-only grant never
discovers or authorizes deletion, and a read+write+delete grant can delete
without publication consent or publishing first.
Commands are available through a separate toolkit, **not registered in the central
transport**. Their schemas must be decoded with `{ onExcessProperty: 'error' }`;
Effect 4 schema annotations do not override parse options. No owner parameter is
accepted by that strict decoder. Only publication commands accept `published`.
Each command must be registered with `.annotate(Tool.Strict, true)` so McpServer
enforces that decoding option; activation also requires a protocol-level
`tools/call` test rejecting excess arguments on every command.
The selected token format is `revision:<positive safe integer>`, starting at 1,
with a ceiling of 9007199254740991. Overflow fails closed, without mutation.
Owner read responses carry versions; anonymous public projections do not.

## Owner reads and publication policy

Owner detail and member reads require `listening:read`. They filter the actor in
SQL, never accept an owner ID, and return the same `not_found` for absent and
other-owner IDs. Collection member pages are bounded like list pages and include
only the actor's mixes, including private notes and versions.

Private creates remain private. `save_mixes` commits one bounded 1-200 item batch
through the same durable receipt as the other commands: inputs are canonicalized
without provider preview/fetch, caller order is preserved, existing saves and
later duplicate canonical URLs stay unchanged, and existing title/notes/status/
visibility are never overwritten. All inserts, the winner assertion and the
receipt commit or roll back in one D1 batch. Editing an owned published mix title, notes or
status is allowed with `listening:write` and explicit warnings that the edit
changes live public pages; publication state is preserved and revisions still
guard every write. Published collection metadata edits follow the same rule.
Membership changes require ownership of both targets and a collection revision
CAS; they never change either publication state, and adding a private mix to a
published collection leaves it hidden from public pages. Changing visibility is
explicit through `set_listening_published` and `set_collection_published`,
which require `listening:publish` and never implicitly publish other fields.

Mix deletion atomically invalidates every affected collection revision before
cascading memberships. Collection deletion cascades only its membership rows and
never deletes saved mixes. Deletion requires `listening:delete` as separate
destructive consent, independent of `listening:publish`. Lifecycle deletion
replays the original receipt after the row is gone after current live authority
checks; unrelated or missing IDs still return `not_found` and never replay
another request's receipt.

The shared store scopes UUIDv4 request keys by actor/client/resource/operation,
hashes normalized input and atomically commits domain statements plus the original
bounded result. Identical retries replay for 24 hours; changed payloads conflict;
expired keys remain nonreusable tombstones. Collection updates normalize omitted
patch fields to null, distinct from an empty description; creation normalizes
omitted description to its persisted empty-string default.

Each mutation and final assertion includes the common fence and the persisted
credential's live SQL authority guard, in addition to owner/revision guards.
The final winner assertion aborts the whole batch on lost CAS. No-op membership
consumes one collection revision. Browser/API metadata and publication edits also
consume versions and clear markers; deletion proves its physical winner before
cascading, including overflow guards for affected collections.

Live target ownership/existence/private state is rechecked before disclosing a
saved receipt, including the original target of a create replay. Lifecycle
deletion replay requires current live authority and the matching owned receipt;
private non-lifecycle replay still requires the target to exist and be owned.
Each replay recheck obtains a fresh authority checkpoint and preserves the
actor/client/resource namespace. Existing session-only HTTP writers construct
P1's real session authority, retain their observed-version CAS, and guard DML
with live SQL; they do not accept PATs. Coupled browser batches end with an SQL
assertion that aborts the transaction on authority loss, including session expiry
between statements. P1 still owns authenticated central transport composition
and activation; this lane does not register the toolkit.

## Verification boundary

`bun run test:d1 src/mcp/listening/listening.d1.test.ts` exercises real migrated D1
and MCP 2026-07-28 with an explicitly injected principal, not persisted OAuth,
including owner detail/member reads and owner isolation.
`commands.d1.test.ts` exercises all commands against migrated D1, including
replay, contention, changed retries, expiry, private/owner guards, published edits,
publication transitions, deletion fanout and browser-writer invalidation with
persisted session authority, and denial without request authority.
`commands.oauth.d1.test.ts` registers disposable OAuth clients, performs real
consent/code exchange for ordinary listeners, and checks publish-only versus
delete-grant separation, scope loss and token revocation against receipt
disclosure. A deliberately stale checkpoint exercises all commands' live SQL
guards after persisted scope removal, proving zero new receipts or mutations.
Only the disposable resource policy enables listening scopes for these tests.
`commands.protocol.d1.test.ts` composes all seventeen capabilities locally and
rejects excess arguments on every command with `Tool.Strict`. P1 must still prove
composition with persisted OAuth grants, consent, revocation and its central
registry at the final integrated head. No production policy, notifications,
schema, exports, migrations or shared fixtures changed.
