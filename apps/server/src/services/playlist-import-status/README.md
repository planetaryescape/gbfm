# Playlist import status (#200)

The optional `PlaylistExecutionHooks` in `music-entity/playlist-tracks.service.ts`
report actual item outcomes. `checkpoint` is a lazy Effect that must recheck
current authority on every execution; it is not a cached grant. `progress`
receives phase, processed, nullable total and failed count. Provider-item failure
advances processed/failed and still fails the aggregate; authority or status-write
failure stops later work. Unknown total is null, not zero. No hook reports queue
acceptance, durable completion or safe mutation replay.

The old untracked callers retain their signatures and results. No membership,
revision or URL-add SQL was changed for these hooks. Checkpoints do not close the
SQL-time authority gap or guard the existing canonical provider writes. Earlier
PL2/P1 ownership notes here are historical; these legacy hooks remain separate
from the current guarded provider worker and MCP paths below, and those paths do
not call them.

## Storage and durable worker authority

Migration `0101_playlist_worker_authority.sql` adds three tables beside schema0025:

- `playlist_worker_authorities` binds one operation to its initiating actor,
  client, resource, OAuth grant reference ID, granted scope snapshot and session
  ID. Verified MCP principals always carry a present `sessionId` that is either
  the verified session ID or explicit `null`; async acceptance rejects an absent
  session binding instead of defaulting it to null. It stores no access/refresh
  token, token hash, secret or provider payload. `resolvePlaylistWorkerAuthority`
  builds a request-independent `CommandCheckpoint` whose SQL `liveGuard` rechecks
  current account role/ban, client/resource disabled flags, current resource
  allowed scopes, live consent scope/resource coverage, grant revocation and
  optional session expiry inside every status mutation and reads. Worker status
  lifecycle is bound to the stored operationId, so a worker cannot read or mutate
  another operation.
- `playlist_import_accepted_intents` stores the immutable minimal accepted command
  identity: mode (`import` or `sync`), validated canonical `sourceKey` (no raw URL),
  pinned optional target playlist/revision, bounded item/page limits, overwrite
  policy and initial cursor offset. A migration trigger rejects updates. Outbox
  retry and worker loaders recover this exact identity and persisted authority
  from D1; queue payloads contain only the operationId and monotonic dispatch
  fence, not trusted authority or intent fields. Provider execution consumes
  these recovered identities through the shared guarded Spotify snapshot,
  import, refresh, sync and enrichment capabilities; the current limits are
  recorded below.
- `playlist_import_item_intents` records bounded pending/completed/failed
  outcome evidence under the same common receipt plus the durable item identity
  needed for replay: stable child request ID, canonical track source key, refresh/
  enrich mode, pinned target entity/revision, title-only overwrite selection and
  the physical child attempt marker. It stores no provider snapshot or raw URL.
  `item-intents` and `coupled-statements` export statements and paired assertions
  that include the supplied Terra child fence in every item, progress/cursor and
  membership DML, assert the item is pending before outcome update and assert
  final item/cursor/progress/membership state for this physical child attempt.
  `makePlaylistSpotifyTrackItemExecutor` integrates the actual same-D1
  `makeGuardedSpotifyRefresh` coupled seam for resolved Spotify tracks, reloads
  persisted authority/intent from D1, replays original receipts, and rolls back
  canonical track, item, status progress/cursor and membership state when any
  child or final assertion fails. Guarded source/claim statements are consumed
  through `track-enrichment-adapter.ts`; the adapter's tested parsing, fault and
  revocation boundaries are described with enrichment below.

Accepted worker jobs attach status, authority and accepted intent in the same
common-receipt batch with `playlistImportWorkerAcceptanceStatements` and must
assert all physical markers. The worker lifecycle exposes import progress/failure,
enrichment progress/completion and expired-lease interruption. Root imported
status persists the first provider snapshot version and remaining total before
any cursor advance, passes that exact version on retries and between pages, and
keeps provider cursor/version through bounded recovery. The outbox dispatcher
records an attempt, sends an operation/fence-linked job only after loading the
accepted intent, leaves retryable pending state on send failure, and accepts
delivery-before-ack races. Worker paths reload persisted authority and accepted
intent and fail closed when the identity or lease cannot be reconstructed; no
legacy provider path is admitted under durable worker identity. Terminal
duplicate delivery is acked without provider calls, while the registered
provider tools are described in `mcp/playlist-edit/README.md`.

Provider admission accepts only live-admin callers with the exact four-scope AND
set `playlists:write`, `catalogue:write`, `catalogue:import` and
`providers:read`. `import_playlist_from_url` accepts an exact Spotify playlist
URL with optional `itemLimit` 1 to 500 (default 500) and `overwritePolicy`
`preserve` (default) or `replace_members`, fixes page size 50 and cursor 0, and
stores canonical source key rather than raw URL; `replace_members` currently
selects best-effort playlist metadata artwork rather than deleting or reconciling
memberships, and track items preserve artwork. `sync_playlist_links` requires
the target playlist's current `expectedRevision` plus a verified
`exact_source` Spotify playlist link whose resolved source identity is bound to
that same playlist; it pins target/revision and preserves current membership,
order, positions and dates without reading external membership pages. Admission
persists status, worker authority, accepted intent and the common receipt in one
batch before queue delivery. Identical UUIDv4 `requestId` retries replay the
original acceptance without repeating preparation or provider work; changed
input conflicts. Replaying while still `importing` may re-send the queue link,
while terminal and enrichment phases do not re-enqueue. Queue delivery failure
after saved acceptance returns unavailable and an identical retry resends.
`add_playlist_track_from_url` is synchronous and creates no status row.

`provider-orchestrator.ts` executes bounded Spotify playlist imports over the
shared guarded import and snapshot contracts. It loads persisted accepted
intent, worker authority and status, requires live authority and an active
importing lease, imports or reuses playlist metadata, then imports each ordered
entry under stable durable child receipt keys and commits canonical track,
membership, item outcome and root progress/cursor in the same child-fenced
batch. It enforces accepted source identity, binds the first provider snapshot
version and remaining total before any cursor advance, requires the exact
version on recovery and between pages, and caps provider calls per invocation
(default 8, allowed 1 to 20). Unavailable entries are recorded as failed and
advance progress; any import failure fails the import closed rather than
inventing enrichment work. The preserve policy keeps playlist artwork; the
`replace_members` overwrite policy selects best-effort staged playlist artwork,
while initial imported track items always preserve canonical artwork. The orchestrator queues
enrichment only after every accepted import entry succeeds.

`sync-orchestrator.ts` executes the registered `sync_playlist_links` workflow
and then dispatches the enrichment stage. It requires persisted sync intent,
live authority and an active importing lease, refreshes only playlist
title/description with best-effort staged artwork through the shared guarded
Spotify playlist sync capability, and checks the observed playlist revision
still matches after artwork recovery. It preserves current membership, order,
positions and dates, never reads external membership pages, records zero import
items and queues enrichment for current members. Duplicate terminal delivery is
acked without provider calls.

`enrichment-orchestrator.ts` selects current playlist members that have a
parseable Spotify track link, reads at most 500 ordered memberships, pins the
enrichment total once, acquires a new enrichment generation (delivery-before-
ack or expired-lease takeover only; it never takes over an import), and
processes at most `maxProviderCalls` items per invocation (default 8, allowed 1
to 20). Each item has a durable intent and stable child request ID using shared
canonical discovery, guarded source-claim and link update capabilities through
`track-enrichment-adapter.ts`, with status/cursor and outcome updates fenced by
the parent worker lease and child attempt. Ordinary item failure records the
failed item and continues later members, finishing `partial` when all targets
are processed with failures; authority or status-write failure stops immediately
without later provider work or synthetic item outcomes, leaving the operation
for a later authorized attempt. Terminal duplicate delivery is acked without
provider work. Persistent source claims validate current authority and receipt
fence in the same atomic batch as worker-fence status/item assertions, so
claim writes roll back when the batch assertion fails. Current-member enrichment
requests `artworkDelivery: 'best_effort'` for discovered track artwork,
separately from initial playlist-import track items which request `preserve`.
Best-effort staging may associate artwork at a new track revision (for example
catalogue revision 1 to associated revision 2); failed or pending best-effort
recovery remains non-guaranteed rather than an initial-import track-artwork
requirement. Best-effort recovery is post-commit: the staging main receipt batch
commits canonical track, item outcome and enrichment progress before
`recoverArtwork` runs. If recovery fails, crashes or remains unfinished, staged
artwork may remain pending or failed, and later worker retries skip the already
completed item; this path has no scanner or automatic revisit. Replay lookup can
recover artwork by item key, but this does not provide or promise a
terminal-retry tool to users.

`worker-entrypoint.ts` and `worker-selection.ts` wire queue processing through
an explicit persisted decision: an `importing` status selects the import
orchestrator for `import` mode and the sync orchestrator for `sync` mode when no
dispatch attempt is attached; `enrichment_pending` or `enriching` with a
dispatch attempt selects the enrichment orchestrator; terminal phases are acked
without provider work; unsupported or stale combinations fail closed as
`PlaylistStatusWorkerNotEnabled` or are acked without work. In-progress,
unavailable and authority-stopped outcomes raise `PlaylistStatusWorkerPending`
so the platform retries. `worker.ts` (code, not proof of production deployment)
routes queue messages carrying `operationId` through this status worker while
legacy jobs without `operationId` keep their existing path, and the maintenance
sweep calls `dispatchPlaylistEnrichmentOutbox({ limit: 10, implementation:
'selected' })`. The outbox records an attempt before send, loads persisted
accepted intent and authority, sends only operation/fence-linked jobs, leaves
retryable pending state on send failure, and accepts delivery-before-
acknowledgment races. The MCP admission, worker orchestration and status
lifecycle share Effect services and layers such as `Database`,
`MusicImportArtwork`, `BoundedSpotifySnapshots`, `PlaylistEnrichmentQueue` and
`PlaylistTrackEnrichmentService` instead of duplicating provider behavior in
each surface.

Adapter behavior covered by D1 tests: `artistNames` JSON arrays decode to
joined artist names, storage faults return `unavailable` before item, cursor,
source or canonical writes, expired source claims converge while unexpired
foreign claims and aliases remain untouched, and revocation between discovery
and claim leaves zero new/reclaimed source writes, progress or receipts.

Remaining limits: provider-call counters are per invocation, not durable attempt
counters; outbox retries use the existing `next_dispatch_at` 60-second delay and platform queue
retries without an added orchestrator backoff cap. The lifecycle exposes lease
`renew`, expired-import interruption and terminal `pruneTerminal`, but the
current worker entrypoint does not schedule renewal or expiry sweeps itself;
lease fences still reject stale work. The worker and scheduler paths are wired
in code, not proof of production deployment, queue binding, resource-policy
approval, granted scopes, consent or current client discovery. There is no
dedicated terminal-retry or cancel tool; playlist deletion retires attached
statuses in its guarded receipt batch.

The specialized status/outbox row has the same common operationId FK, actor
CASCADE and trusted client/resource strings, not another receipt ledger. Session
namespace is `gbfm:session`, PAT namespace `gbfm:pat:${persistedKeyId}` only on
existing supported handlers; both use the configured `/api` resource. Do not
manufacture OAuth rows. `get_playlist_import_status` reads only the original
64-hex operation ID within the persisted actor/client/resource namespace,
requires live admin authority plus `catalogue:write` and `catalogue:import`,
rechecks authority before and after disclosure, omits expired terminal receipts,
and performs no provider or worker work.

Phases: importing, enrichment_pending, enriching, completed, partial, failed,
interrupted, retired. Distinct import/enrichment counters reflect real outcomes;
completed requires known exhausted totals and no failures. Partial requires a
successful completed import and an actual enrichment failure. Interrupted records
an ambiguous/lost attempt, not invented failed items or completion.

Target ID/revision and cursor position/track ID are each all-or-none. Terminal
rows have no cursor, active lease or pending dispatch. Partial's scalar aggregate
proof survives target pruning; there is no artificial pruned flag. Pending
dispatch has a due timestamp, sent has an acceptance timestamp, none has neither.
Queue acceptance never means work completed. Delivery can duplicate; a worker
must acquire a physical UUID/generation/unexpired DB-time fence before work.

Initial importing lease: 60 seconds. The lifecycle exposes a 20-second renewal
method for the exact original attempt, forbids import takeover, and records an
expired import as interrupted when the expiry operation is called; current
worker entrypoints do not schedule those calls themselves. Enrichment lease:
acquire enrichment_pending -> enriching, renew for the same worker, and take over
only after expiry with a new UUID/generation. Every progress/transition needs
fresh authority and the lease fence. Provider import pagination uses page size 50
and at most 500 accepted entries; enrichment reads at most 500 current memberships.
Both phases pin the playlist revision; do not silently rebase a changed playlist.

No raw provider URL, token or provider snapshot is stored. Receipt result TTL
does not expire active work. Terminal pruning clears resumable target/cursor/
lease data while retaining safe aggregates under the common tombstone policy.
Guarded playlist deletion must retire matching statuses, cancel dispatch and
clear resumable data in the SAME parent physical-winner transaction before
DELETE; a standalone pre-delete update or fictional FK cascade is unsafe.

The status-retirement statement helper and migrated-D1 proof consume schema0025.
No existing queue log or enqueue:void result is treated as persisted status. The
retirement helper itself only contributes SQL to the caller's guarded batch;
separate modules now wire provider admission, the status worker and scheduled
outbox dispatch in code, without proving production deployment or activation.

## Status retirement composition (supersedes the pending helper above)

This layer consumes schema0025 on P1's named `b1b3345` prerequisite. It does not
start imports, admit a provider, create receipts, enqueue work, or wire a worker.

`playlistImportRetirementStatements({ playlistId, ctx, parentWinner, liveGuard,
now })` returns prepared statements only. PL2 must put them after its playlist CAS
and before parent DELETE in the **same** common-operation batch. `parentWinner`
must prove the playlist marker equals `ctx.attemptId`; the receipt fence alone
does not prove the playlist CAS won. The final delete assertion must require live
authority, the physical command winner, parent deletion, and no status still
referencing the deleted playlist. There is deliberately no playlist FK or
standalone retirement call.

Absence is not evidence of a physical DELETE: a fresh request against an already
absent parent must not save `deleted: true`. The test composition keeps its
guarded single-parent DELETE immediately before receipt finalization and asserts
`changes()=1` there. This proof depends on that exact adjacency; inserting another
statement between DELETE and finalization invalidates it. Other compositions
must provide their own durable physical-delete witness.

Retirement applies across all namespaces attached to the deleted playlist. It
sets `phase=retired`, timestamps and the physical marker; increments revision;
clears target/revision, cursor, worker attempt/lease and dispatch timestamps; and
sets dispatch to `none`. Safe aggregate counts, generation and dispatch attempts
remain. Revision exhaustion must fail the entire coupled batch, never be filtered
out as a skipped status.

`playlistImportWorkerFence({ operationId, namespace, attemptId, generation,
phase })` returns SQL checking the trusted actor/client/resource tuple, UUID,
generation, worker phase and an unexpired **database-current-time** lease. It is
ownership evidence, not authorization. Every worker mutation must additionally
include fresh live SQL authority, its operation fence, status revision CAS and
any target revision/physical winner needed by that mutation. It cannot fence
remote provider effects or replace transport admission.

The migrated-D1 tests exercise these statements inside the real common receipt
store: concurrent retry/lost-response replay, changed payload conflict, authority
revocation after lookup, stale/wrong parent winners, missing receipt fence,
cross-namespace whole-batch capacity rollback, and stale/expired worker fencing.
The test delete plan is a controlled composition seam, **not** proof of the
current service integration, production deployment or provider activation.
