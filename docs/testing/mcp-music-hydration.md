# MCP catalogue hydration budget

From `apps/server`:

```sh
bun run test:d1 src/mcp/music-read/hydration.d1.test.ts
GBFM_HYDRATION_BENCHMARK=1 bun run test:d1 src/mcp/music-read/hydration.d1.test.ts --testTimeout 120000
```

The integration fixture sends JSON-RPC through the production catalogue toolkit
and migrated local Miniflare D1. It injects the actor, retaining the live account
check. It does not measure OAuth admission, remote network time or production
latency.

## Recorded local comparison

Both runs used the same final mixed 50-reference fixture, five warmups and 30
samples. The baseline substituted only the immutable service source from
`0476687f08ca379dba68a597f33349dec1485936` through a temporary Vite loader.
Toolkit, test, runtime and other application modules were unchanged.

| Metric              | Original service | This change |
| ------------------- | ---------------: | ----------: |
| Queries per request |               99 |           3 |
| p50, ms             |           659.45 |       55.38 |
| p95, ms             |           866.03 |       89.25 |

The final comparison is **11.9x faster at local p50** and supersedes an earlier
27.6x result. It is not an estimate of fleet-wide saved time.
Versions: Bun 1.5.0, Effect 4.1.6, Vitest 5.0.5, Drizzle ORM 0.45.4 and
Miniflare 5.20260801.1-alpha.

To compare another implementation, keep this fixture and dependencies fixed and
substitute only `src/mcp/music-read/service.ts` in a disposable environment.
Run the `constant query budget for mixed batches` case with benchmark output
enabled. The original service prints its timings and then fails the three-query
assertion with 99 queries. Do not remove that assertion to obtain a green baseline.

## Regression coverage

The cases preserve order, duplicate references, missing and wrong-kind results,
same-ID isolation across kinds, status filtering, URL safety, per-entity top-20
links, the 21st-link sentinel, empty pages and disappearing relationship targets.
Existing suites retain response-size and OAuth release checks.

The skew case compares 40 versus 4,000 links per entity, with 8,000 unrelated
links. The rejected window-ranking implementation read 16,033 rows; the final
indexed top-21 query reads 91 in both fixture sizes. The outer sort can receive
at most 1,050 links from a 50-reference batch. A long rejected-link prefix may
still require scanning to find 21 verified links, as with the original query.

Query counts, execution plans and local D1 row-read metadata are distinct
evidence. A small response alone does not prove bounded database work.
All nine existing catalogue tools retain their contracts. No new MCP tools,
permissions, schema changes or indexes are introduced.
