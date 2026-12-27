# Tool-call occupancy audit

Run locally with Bun:

```sh
bun scripts/tool-call-audit/cli.ts /private/path/metadata.jsonl
bun test scripts/tool-call-audit/measure.test.ts
bun x tsgo --project scripts/tool-call-audit/tsconfig.json
```

The input is metadata-only JSONL. Do not supply transcripts, reasoning, prompts,
tool arguments, tool results or credentials. Unknown fields are rejected.
Keep collected history and source mappings in a private, user-owned directory,
not in this repository. There is no automatic upload or remote access.

Each line has this shape:

```json
{
  "identity": "canonical-source:session:call",
  "harness": "fixture",
  "machine": "fixture",
  "session": "session",
  "tool": "shell",
  "wrapper": false,
  "outcome": "success",
  "startMs": 100,
  "endMs": 200,
  "nativeDurationMs": 90
}
```

`identity` is the collector's stable invocation key across exact source replicas.
Use distinct identities for genuinely distinct invocations. Conflicting replicas
fail the audit. Reconcile OpenCode-native versus proxied calls at collection time;
the analyzer cannot infer whether similar calls are the same execution.
Outcome is `success`, `error`, `cancelled` or `unknown`.
Optional `waitKind` is `backend`, `human`, `delegated` or `unknown`.
The collector assigns it from verified tool semantics, not a loose name match.
For example, an OpenCode user-input question is human waiting, not a slow search.
Omitting classification means `unknown`, never assumed backend time.
Missing times are explicit `null`, never inferred from nearby records.
The collector marks containers as `wrapper: true` only where nested operations
are available and excluded to avoid double counting. Unobserved nesting remains
a coverage limitation, not a guess.

## What the numbers mean

- `intervalSumMs` sums valid end-minus-start intervals.
- `sessionOccupancySumMs` unions overlapping intervals within each
  machine/harness/session, then sums those session occupancies. It is not fleet
  wall time: sessions and agents can run concurrently.
- Native `durationMs` may use a different clock or exclude transport/setup.
  Native and timestamp-derived sums and percentiles stay separate.
- Percentiles use nearest-rank over measured calls, including valid zero durations.
- Missing starts, missing ends, invalid intervals and invalid native durations
  remain visible. Excluded wrappers and exact duplicate records are counted.
- Tool groups are ranked by timestamp-derived occupied time, not estimated savings.
  Do not sum their union values to obtain the global session union.
- `occupancyByWaitKind` keeps backend, human-input, delegated/model and unknown
  waits separate. Unions across these categories can overlap and must not be
  added to obtain critical-path time. Human-input hours are not tooling latency.

None of these is automatically **user waiting**. Model generation, other agents,
user interaction and tool work may overlap. No active-work share can be reported
without turn boundaries and a justified denominator.

## Collector evidence required

Pair every historical result with a private source manifest listing machines,
harnesses, source paths, date coverage, pagination/extraction completion,
record counts, missing timing, deduplication rules and unreachable sources.
Publish only reviewed aggregate metrics and sanitized fixture cases.
This analyzer is internal audit tooling, intentionally not a production MCP tool.
It neither establishes a historical failure reproduction nor proves a speedup.
