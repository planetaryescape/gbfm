# Specialized lifecycle — not activated for providers

This layer consumes schema0025 and `0101_playlist_worker_authority.sql`. It
introduces no second ledger, raw provider data, runtime registration or provider
admission. `makePlaylistImportStatusLifecycle` accepts either request-scoped
`CommandAuthority` or the persisted worker authority resolved from
`playlist_worker_authorities`; the worker variant also binds all reads/mutations
to that stored operationId. Outbox dispatch is an executable library effect
requiring Database and PlaylistEnrichmentQueue; it is not yet wired to a runtime
scheduler and sends only operation/fence-linked jobs after loading persisted
accepted intent. Worker provider execution remains fail-closed pending Terra's
typed provider contract.

`playlistImportAcceptanceStatement({ ctx, authority })` attaches generation1
importing state to the same pending common receipt, using SQL database time for
its 60-second lease. The accepting caller must include the physical status marker
in its final assertion. This is acceptance only, never imported/created success.
The fixture exercises a controlled admitted source, not an external provider.

`makePlaylistImportStatusService` requires Database and request-scoped P1
CommandAuthority. Every call checks catalogue-write authority; SQL includes the
fresh guard and immutable trusted actor/client/resource tuple; disclosure checks
authority again. Mutations additionally require expected status revision and an
existing complete/expired common receipt. Receipt TTL does not cancel inflight
work. No browser or PAT OAuth rows are fabricated, and current PAT catalogue
capabilities are not extended.

- `renew` checks the exact UUID/generation/phase and DB-time lease, never reviving
  an expired worker. Callers should renew on the agreed 20-second cadence.
- `enqueueEnrichment` requires a live importing lease, complete successful actual
  import counters and the pinned playlist revision. Enrichment total stays
  unknown until an actual pinned work snapshot exists.
- `noteDispatchAttempt` leaves the outbox pending and advances the retry time by
  60seconds before the send. `acknowledgeDispatch` is called only after a real
  successful queue send. Neither operation means enrichment completed.
- `acquireEnrichment` accepts delivery before the dispatch acknowledgment, or an
  expired enrichment worker. It CASes the generation and pinned parent revision,
  preserving committed cursor and outcomes on takeover. It never takes over an
  importing operation.
- `interruptExpiredImport` records ambiguity without inventing a failed item.
- `pruneTerminal` clears terminal target references only after receipt TTL, and
  preserves safe aggregate outcomes. It never prunes an inflight worker.

`recordImportProgress`, `failImport`, `recordEnrichmentProgress` and
`completeEnrichment` enforce the physical UUID/generation/phase/DB-time lease
fence, monotonic counters, pinned totals and exact completion/partial aggregate
proofs. Worker authority is durable and revocable via live OAuth consent,
account role/ban, client/resource state, resource allowed scopes, grant
revocation and optional session expiry; no token or secret is stored.

P1 still owns scheduler/runtime composition. Accepted command identity is
immutable in `playlist_import_accepted_intents` and loaded from D1 after crash;
verified principals always carry explicit verified-or-null session binding, and
acceptance rejects absent identity. Workers without reconstructible genuine
authority fail before providers. Item intent statements, progress/cursor and
membership plans are guarded by both the parent worker fence and Terra's supplied
child physical-operation fence; coupled outcomes use the physical child attempt
marker instead of accepting any old completed row. `spotify-track-adapter.ts`
executes the actual Terra guarded Spotify refresh coupled seam for resolved track
items and proves rollback/replay/revocation without activating unfinished MCP
provider tools. `provider-orchestrator.ts` adds the bounded Spotify playlist
import orchestrator over the frozen bounded snapshot and guarded import
contracts: it persists the first snapshot version before cursor advancement,
passes the exact version on retry and across pages, enforces accepted source
identity, budgets provider calls per invocation, preserves durable item intents,
and commits item/membership/progress/cursor DML in the same child-fenced batch.
Non-preserve playlist metadata staged artwork recovery is proven against real
`MusicImportArtwork`; track items truthfully preserve artwork. Worker queue
selection runs the import orchestrator only for persisted import/importing state
and fails closed for sync/enrichment; scheduler outbox dispatch uses the same
selection so unsupported dispatches do not enter retry loops. Sync execution,
durable provider-attempt counting beyond per-invocation budget, and production
deployment/activation remain gaps. PL2 still owns parent deletion and consumes
PR595 only after P1 names serial adoption.
