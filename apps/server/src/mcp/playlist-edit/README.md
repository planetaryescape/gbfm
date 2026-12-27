# Playlist curation through MCP

## Registered capability

The central MCP route imports `PlaylistEditToolkit` and
`PlaylistEditHandlersLayer`, registering the seven local playlist mutations,
`preview_playlist_changes`, `get_playlist_for_edit`, guarded `delete_playlist`,
synchronous guarded `add_playlist_track_from_url`, asynchronous
`import_playlist_from_url`, `sync_playlist_links` and the private
`get_playlist_import_status` read. Code registration is not proof of production
deployment, resource-policy approval, granted scopes, consent or current client
tool discovery.

`add_playlist_track_from_url` is synchronous and guarded. Before provider work,
the common operation store persists an accepted-intent receipt under operation
`add_playlist_track_from_url` with the full normalized intent: `playlistId`,
pinned `expectedRevision`, canonical HTTPS track URL, track type and preserve
artwork policy. Read-only preparation pins the playlist revision; the accepted
receipt asserts live authority and unchanged target revision at commit. It does
not run providers inside preparation and does not claim the whole workflow is
atomic.

With the command's UUIDv4 `requestId`, it then checks the existing shared
`MusicUrlImport` receipt in read-only status mode so a replay never calls
providers. On a fresh import key it rechecks the pinned playlist revision, then
executes the shared guarded `import_music_url` track import with
`artworkDelivery: 'preserve'` (provider and source work outside DB, explicit
track type, no artwork upload), rejects any non-track resolution, and appends
the resolved existing GBFM track through the shared `add_playlist_tracks`
receipt/revision CAS using the same requestId. It rechecks live authority before
acceptance, before provider work, before playlist mutation and before result
disclosure.

A stale playlist revision fails before acceptance and provider work. If a
concurrent playlist edit occurs during provider work, the catalogue track import
may still commit, but playlist membership remains unchanged and the tool returns
conflict with an explicit accepted/may-have-committed message. Identical retries
replay acceptance and import receipts, perform no second provider call, never
rebase, and keep conflicting membership. Reusing the same requestId with a
changed `playlistId` or `expectedRevision` conflicts at the accepted-intent
receipt hash, so it cannot create a new semantic operation after partial success;
a new revision requires a new requestId. Successful completion is returned as
`completion: 'completed'` with both the acceptance operationId and playlist
operation result. Requires `playlists:write`, `catalogue:write`,
`catalogue:import` and `providers:read` (no publish or delete consent). It
resolves one track URL and creates no asynchronous import-status row.

`import_playlist_from_url` and `sync_playlist_links` are registered
asynchronous provider acceptance tools. Both require live admin authority and
the exact four-scope AND set: `playlists:write`, `catalogue:write`,
`catalogue:import` and `providers:read`. Missing any scope hides the tool and
denies a call before any operation receipt or status row is created. Acceptance
persists immutable normalized intent, durable verified grant/session authority,
the initial status row and the common operation receipt in one batch before
queue delivery. It returns `status: 'accepted'` with the 64-hex `operationId`;
acceptance and queue delivery are not provider or terminal completion.

- `import_playlist_from_url` requires an exact Spotify playlist URL, a new
  UUIDv4 `requestId`, optional `itemLimit` from 1 to 500 (default 500), and
  optional `overwritePolicy` of `preserve` (default) or `replace_members`.
  Accepted intent fixes page size 50 and cursor offset 0, stores only the
  canonical source key rather than the raw URL, and has no target playlist yet.
  The `replace_members` name does not delete or reconcile existing memberships;
  currently it selects best-effort playlist metadata artwork delivery while
  track entries always preserve canonical artwork. Bounded import imports at
  most `itemLimit` ordered entries and commits playlist metadata, each resolved
  track, membership, item outcome and progress/cursor under guarded receipts.
  Provider calls are capped per invocation (default 8, allowed 1 to 20), and
  the first provider snapshot version and remaining total are persisted before
  any cursor advance. Exact snapshot version and accepted source identity are
  required on retries and between pages; a changed source or snapshot fails
  closed. The worker queues enrichment only after every accepted import entry
  succeeds.
- `sync_playlist_links` requires an existing `playlistId`, its current
  `expectedRevision`, and a new UUIDv4 `requestId`. It requires an existing
  verified playlist link with `confidence: 'exact_source'` and a resolved
  Spotify playlist source identity bound to that same GBFM playlist. A stale
  revision, missing/wrong-platform link or unresolved/mismatched identity fails
  before acceptance. Sync pins the target playlist and revision, refreshes only
  playlist title/description with best-effort staged artwork, preserves current
  membership, order, positions and dates, and queues enrichment for current
  members that have a parseable Spotify track link. It never fetches or
  reconciles external playlist membership pages.

Admission replays are keyed by actor, client, resource, operation name and
UUIDv4 `requestId`. Identical retries return the original acceptance with
`replayed: true` without re-observing the target or repeating preparation or
provider work; reusing the key with changed normalized input conflicts at the
common receipt. A replay while the persisted status is still `importing` may
re-send the queue link, while terminal and enrichment phases never re-enqueue.
If acceptance is saved but queue delivery fails, the call returns unavailable
and an identical retry replays acceptance and re-sends while still importing.

`worker.ts`, `worker-entrypoint.ts`, `worker-selection.ts`,
`provider-orchestrator.ts`, `sync-orchestrator.ts`,
`enrichment-orchestrator.ts` and the outbox modules wire code paths for bounded
import, sync metadata refresh and current-member enrichment. Worker jobs carry
the operation ID and dispatch attempt fence, not trusted intent or credentials;
persisted authority and accepted intent are reloaded from D1 on every worker
attempt. Import resumes from its persisted version/cursor, sync refreshes
metadata then queues enrichment without membership changes, and enrichment
processes at most 500 current members with durable item intents. Ordinary
enrichment item failures are recorded and later members continue, producing
`partial` after all targets are processed; live authority or status-write
failure stops immediately without later provider work or synthetic outcomes.
Duplicate delivery for terminal phases acks without provider calls. There is no
dedicated terminal-retry or cancel tool; guarded playlist deletion retires
attached statuses, and a later operation needs a new requestId. See
`services/playlist-import-status/README.md` for lifecycle, lease and status
namespace details.

Track enrichment parsing and failure boundaries are D1-tested. Serialized
`artistNames` are decoded from their JSON string array and joined into discovery
artist names; storage/read failures return `unavailable` before item, cursor,
source or canonical writes; expired source claims converge only under the
current receipt fence and live authority while unexpired foreign claims and
aliases remain untouched; and revocation between discovery and claim leaves no
new or reclaimed claims, canonical writes, status progress or receipts. Source
claims share the atomic receipt batch with the coupled worker-fence, status and
item assertions, so a failed assertion rolls the whole batch back.

Initial playlist-import track items request `artworkDelivery: 'preserve'` and
keep canonical track artwork. Current-member enrichment after import requests
`artworkDelivery: 'best_effort'`; the worker stages discovered track artwork and
`MusicImportArtwork` may associate it as a new track revision. Sync D1 coverage
proves a delivered best-effort track artwork association at the pinned
catalogue revision (catalogue revision 1 becomes associated revision 2), while
best-effort recovery is still not a delivery guarantee and may remain pending
or failed without becoming an initial-import track-artwork requirement.
Best-effort recovery is post-commit: the staging main receipt batch commits
canonical track, item outcome and enrichment progress before `recoverArtwork`
runs. If recovery fails, crashes or remains unfinished, staged artwork may
remain pending or failed, and later worker retries skip the already completed
item; this path has no scanner or automatic revisit. Replay lookup can recover
artwork by item key, but this does not provide or promise a terminal-retry tool
to users.

`delete_playlist` requires live admin authority plus `playlists:write` and the
separate `playlists:delete` destructive consent. Existing `playlists:publish`
grants only publish/unpublish visibility and do not authorize deletion;
`playlists:write` plus `playlists:delete` deletes without requiring publish
consent. It requires a UUIDv4 `requestId`, `playlistId` and caller
`expectedRevision`. The shared
authoritative `buildPlaylistDeleteStatements` capability in
`services/music-entity/playlist.service.ts` builds the fenced batch: it advances
the parent revision and stamps the physical attempt, retires every import status
attached to the playlist through the authoritative
`playlistImportRetirementStatements`, removes playlist links and source
identities, asserts the winning parent marker, and then physically deletes the
playlist row (membership rows cascade). The guarded DELETE is immediately before
common receipt finalization, so the final assertion proves `changes()=1`, target
absence and no remaining status references. Post-music references remain
restrictive and roll the whole batch back rather than cascading implicitly.
Authorized identical retries replay the original saved result for 24 hours after
deletion without requiring the row to exist; a fresh key against an absent or
stale target returns `not_found`/`conflict`. Revoked or downgraded authority is
rechecked before disclosure. The legacy HTTP service `deletePlaylistEffect`
keeps its existing signature and unversioned browser semantics while reusing the
same shared cleanup/retirement builder with neutral legacy guards; its handler
authorization remains the authority boundary and no synthetic OAuth principal or
scope is created.

`get_playlist_import_status` receives the statuses created by
`import_playlist_from_url` and `sync_playlist_links`; synchronous URL-add creates
no status row. It requires live admin authority plus `catalogue:write` and
`catalogue:import`. It takes the original 64-hex `operationId`, and delegates to
`makePlaylistImportStatusService.read` with the same live persisted
actor/client/resource namespace check and authority rechecks before and after
disclosure. It never crosses namespaces, never returns expired terminal
receipts, and performs no provider or worker work.

`get_playlist_for_edit` requires live admin authority and `playlists:write`. It
returns the current revision, metadata, publication time and complete ordered
memberships, including unpublished playlists. It excludes creator/curator IDs,
rejects more than 500 memberships and bounds its duplicated response to 230000
UTF-8 bytes. One D1 batch reads the header and at most 501 memberships using the
playlist primary key and `(playlistId, position)` index. Query count does not
grow per track.

Existing website payloads remain unchanged. Metadata, add/remove, Spotify append,
reorder and import writes advance the parent revision. Dependent membership
writes check a unique physical parent marker, not the preceding statement's
`changes()` value. MCP commands also compare observed metadata and the complete
membership set inside their parent CAS, so late legacy changes cannot be
overwritten even if they do not advance a revision.

`playlists:write` grants a 128 KiB request limit, allowing a 500-ID reorder above
the usual 16 KiB limit. Existing creator/draft grants retain their 256 KiB limit.
Publishing still requires the separate `playlists:publish` grant. Creating or
editing metadata never publishes a playlist.

The toolkit integration test uses the full production HTTP composition with
disposable D1 and real OAuth grants. It covers catalogue lookup, album-track
ordering, discovery/scope isolation, private draft reads, retries, publication
consent, competing commands, a 500-track reorder and overflow refusal. The
service integration test interleaves website and MCP writes, including changes
between observation and commit.

Current registration and worker orchestration are above. The sections from
`## Historical PL2 #534 lane` through `## Runtime seam` record the original PL2
lane and are historical, not the current registration or deployment state.

## Historical PL2 #534 lane

This is **not full PL2 delivery**. Seven local mutation handlers plus preview
execute through the common receipt store and existing playlist service. The
toolkit is composed in isolated real OAuth/MCP tests, not centrally registered.
Browser/API writers and provider commands have not been cut over. PL1 PR #577
remains unchanged and its reviewed delta is included in the named base once.

Branch `feat/534-playlist-commands` starts from P1's named PR #575 prerequisite
`b1b3345d92bb1455f1e942c21e9b361d7a394073`, then adds only new PL2 changes.
No sibling schema/provider code is incorporated. Schemas 0020–25 are already in
that base; this lane does not edit DDL.

## All selected capabilities retained

Every mutation carries UUIDv4 `requestId`; every existing-target mutation carries
GBFM `playlistId` and safe nonnegative integer `expectedRevision`. Scope mapping
does not confer authority: the service enforces current persisted
grants, admin role, target access and SQL-time authority, including on receipt
replay. Curator attribution is not a role. No Spotify-account authority exists.

| Selected wire name            | Additional input                               | Scopes                                                            | Present preparation                                                           |
| ----------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `create_playlist`             | Complete title/slug/description/cover metadata | `playlists:write`                                                 | Unpublished empty desired state, revision 0; no identity allocated            |
| `update_playlist`             | Nonempty metadata patch                        | `playlists:write`                                                 | Omitted preserves; explicit null clears nullable fields                       |
| `add_playlist_tracks`         | 1–100 distinct existing GBFM track IDs         | `playlists:write`                                                 | Append absent IDs in caller order, retain existing membership dates/positions |
| `remove_playlist_tracks`      | 1–100 distinct IDs                             | `playlists:write`                                                 | Remove named members; absent members no-op, surviving gaps retained           |
| `reorder_playlist_tracks`     | Complete distinct ordered ID set, max 500      | `playlists:write`                                                 | Exact set required, positions become 0..n−1, dates retained                   |
| `add_playlist_track_from_url` | HTTP(S) track URL without credentials         | `playlists:write catalogue:write catalogue:import providers:read` | Synchronous shared safe track import receipt plus guarded playlist add CAS; artwork preserved; preview unavailable |
| `sync_playlist_links`         | Target and revision                            | Same four import/provider scopes                                  | Input/scope contract only; accepted/completed status unresolved               |
| `preview_playlist_changes`    | A complete proposed mutation command           | Same scopes as proposed mutation                                  | Envelope contract; local planner returns exact before/after, no receipt/write |
| `publish_playlist`            | Target and revision, no timestamp payload      | `playlists:write playlists:publish`                               | Immediate publication at trusted captured time; already public no-op          |
| `unpublish_playlist`          | Target and revision                            | `playlists:write playlists:publish`                               | Explicit null publication; already unpublished no-op                          |
| `delete_playlist`             | Target and revision                            | `playlists:write playlists:delete`                                | Guarded parent CAS, status retirement, links/identities cleanup and physical delete; replay after deletion |
| `get_playlist_import_status`  | Original 64-hex operationId                    | `catalogue:write catalogue:import`                                | Private same-namespace status read; no provider/outbox work                   |

Metadata cannot carry publication, creator or curator fields. Boundary decoding
rejects excess fields rather than silently stripping an attempted publication
change. No broad update payload publishes a playlist. A future-dated row can be
published immediately only by the explicit publish command. This is not a
scheduled-publication feature.

## Planner seam

`contracts.ts` exports the nine mutation schemas, their union `PlaylistCommand`,
`PreviewPlaylistChanges`, `decodePlaylistCommand` and `playlistCommandScopes`.
`LocalPlaylistCommand` excludes URL-add and sync. Preview inherits the exact
proposed mutation's complete scopes; previewing a provider command does not call
providers or pretend that unresolved import effects are known.

`planner.ts` exports:

```ts
planPlaylistChanges({
  command: LocalPlaylistCommand,
  snapshot: PlaylistState | null,
  now: number,
  catalogueTrackIds: ReadonlySet<string>,
})
```

This returns an Effect with `ValidationError | ConflictError` and no dependencies.
`PlaylistState` contains playlistId/revision, explicit metadata, nullable epoch-ms
publishedAt and at most 500 `{trackId,position,addedAt}` memberships. Results contain
operation, target (null for an unallocated create), expectedRevision, resulting
revision, changed, and complete before/after states. Dates remain epoch ms.
Snapshot target/revision and membership uniqueness are checked. Adds require one
bounded catalogue-existence read by the future service; missing tracks fail,
never silently import or disappear. Track/album catalogue timestamp policy is
unchanged. Preview exposes no actor IDs, provider metadata or raw receipt state.

No-ops still check the caller revision. Changed state advances revision exactly
once; exhausted revisions/positions and >500 membership results fail rather than
overflow or truncate. A no-op at MAX_SAFE_INTEGER is permitted at the planner
level, but the executor must still acquire the physical winning marker without
incrementing revision. Inputs and snapshots are not mutated.

## Runtime seam

`services/music-entity/playlist.service.ts` exports
`applyPlaylistCommandEffect(LocalPlaylistCommand)` requiring `Database`,
`CommandAuthority`, and `McpOperationStore`. Its bounded acknowledgment contains
`playlistId`, `revision`, `changed`, `membershipCount`, `operationId`, `replayed`.
Receipt lookup precedes observation, so an exact retry returns the original
committed result even after later edits. Replays still require current authority
and target existence. Observation reads at most 501 members; >500 fails closed.
The target CAS saves the physical attempt marker even for a no-op. Each dependent
membership statement and final assertion checks that marker, resulting revision,
common receipt fence, and live SQL authority. No `changes()` carryover is used.

`previewPlaylistCommandEffect(LocalPlaylistCommand)` requires `Database` and
`CommandAuthority`, shares the desired-state observation, rechecks authority,
and limits the duplicated MCP envelope to 250000 UTF-8 bytes. It writes no
receipt or domain data. Applying a preview repeats observation and CAS; preview
is never a reservation. `toolkit.ts` exports `PlaylistEditToolkit` and
`PlaylistEditHandlersLayer`; authority is resolved per call, not at construction.

Migrated-D1 tests exercise the service with a persisted browser session authority
and the toolkit through actual OAuth grants plus `makeMcpRoutes`: create/replay,
changed-input conflict, concurrent revision contenders, original replay after
later edits, preview without writes, rejection of hidden publication fields,
separate publish consent, no-op publication and ban denial. These are not proof
of browser route cutover or canonical/provider writer safety.

## Current registration and integration

The central route composition imports `PlaylistEditToolkit` and
`PlaylistEditHandlersLayer`, which include all fourteen tools in this directory:
the seven local playlist mutations, `preview_playlist_changes`,
`get_playlist_for_edit`, `delete_playlist`, `add_playlist_track_from_url`,
`import_playlist_from_url`, `sync_playlist_links` and
`get_playlist_import_status`. Handlers use the already-composed `Database`,
`McpOperationStore`, `PlaylistEnrichmentQueue` and request-scoped
`CommandAuthority`. `PlaylistEditHandlersLayer` internally provides the existing
`MusicUrlImport` layer stack (execution authority, artwork layer and
`McpArtworkStoreLayer` from the same Database) so URL-add is executable without
a central route edit. The worker composition separately provides the status
worker and outbox paths described above. Central guide text, resource policy and
registry tests remain owned outside this README.

Tool discovery uses these exact scopes:

- `delete_playlist`: `playlists:write` + `playlists:delete` (admin-only).
- `add_playlist_track_from_url`, `import_playlist_from_url` and
  `sync_playlist_links`: `playlists:write` + `catalogue:write` +
  `catalogue:import` + `providers:read` (admin-only; all four required).
- `get_playlist_import_status`: `catalogue:write` + `catalogue:import`
  (admin-only).

`playlists:delete` is the dedicated deletion consent owned by the parent core
scope addition/admin role rule/consent labels. Existing `playlists:publish`
grants remain publish/unpublish-only and do not grant deletion; tokens with
`playlists:write` + `playlists:publish` without `playlists:delete` hide and deny
`delete_playlist`. Tokens with `playlists:write` + `playlists:delete` can delete
without publish consent. Provider acceptance checks live admin role, account
ban, client/resource state, current allowed scopes, live consent coverage and
grant revocation before and during admission; worker authority persists grant
and scope references for those same live checks without storing tokens. Status
reads require the same persisted actor/client/resource namespace and recheck
authority before and after disclosure.

Code registration and worker wiring are not proof of production deployment,
queue activation, resource-policy approval, granted scopes, consent or current
client tool discovery.

## Current limits and boundaries

- Browser/PAT/API payloads and remaining playlist writers still need the same
  request/revision contract, explicit publication route and guarded backend;
  current optional-free legacy payloads are not safe cross-channel fencing.
  Imports, link enrichment, deletion and membership edits must participate in
  revision invalidation too.
- Existing PAT policy deliberately excludes playlist commands; do not expand it.
  I1 owns canonical `updateArtwork`/`updateEntityMetadata` and refresh/enrichment
  fences. Their raw writers remain an explicit all-writer gap pending reviewed
  named adoption; the guarded MCP paths cannot compensate for unrelated writers.
- Legacy `playlist-tracks.service.ts` and canonical repository refresh paths
  remain outside the MCP worker guarantees. The registered provider workflows
  use their bounded guarded orchestrators, shared canonical capabilities and
  per-item receipt/fence assertions rather than treating those legacy writes as
  safe cross-channel operations. `mcp/music-import` still rejects direct
  playlist imports; bounded playlist import goes through the provider worker.
- Initial playlist-import track items preserve canonical track artwork, while
  current-member enrichment uses best-effort staged track artwork and
  best-effort playlist metadata artwork; delivered associations record their
  new revision, but pending/failed best-effort recovery is not a delivery
  guarantee and does not turn into an initial-import track requirement.
- Provider admission uses typed unavailable results for storage/status lookup
  faults on replay, and track enrichment tests cover storage faults, serialized
  artist-name decoding, expired-claim convergence, foreign-claim isolation, and
  authority revocation rollback. These boundaries do not make downstream
  providers or best-effort artwork delivery atomic with outside work.
- Worker provider-call budgets are per invocation (default 8, maximum 20), not a
  durable attempt counter. Outbox retries use the existing 60-second
  `next_dispatch_at` delay and Cloudflare queue retry semantics without an
  additional orchestrator backoff cap. `renew`, expired-lease interruption and
  terminal pruning exist in the status lifecycle service, but the current
  worker entrypoint does not schedule renewal or expiry sweeps itself; lease
  fences still reject stale work. Production deployment, queue activation,
  granted scopes and client discovery are unproven here.
- P1 owns per-tool request budgets (500 IDs may exceed the existing 16 KiB
  non-draft admission limit; delete needs the 128 KiB `playlists:write`
  allowance, while URL-add, provider admission and status inputs are small).
  Actual concurrent browser-route versus MCP proof and final integrated checks
  remain outside this document.

No production/provider operations, deployment, merge or auto-merge is authorized.
