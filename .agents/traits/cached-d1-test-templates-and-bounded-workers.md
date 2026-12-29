---
name: cached-d1-test-templates-and-bounded-workers
subject: Local D1 and SQLite test harnesses and Vitest worker configurations
requirement: Initialize local D1/SQLite test databases by cloning a lazily
  cached, pre-migrated template rather than re-running full migrations per test
  file, and cap local Miniflare/D1 worker concurrency to prevent contention
  timeouts.
applicability: Applies to D1/SQLite test helpers, Vitest configs, and server
  test suites running against local Miniflare/workerd or local SQLite databases.
  Does not apply to tests specifically verifying the migration runner itself.
purpose: Cut local and CI test runtime by orders of magnitude while preventing
  SQLite/Miniflare contention flakes.
---
Derived from PRs #655 and #661:
- `apps/server/src/test/migrate-d1.ts` lazily builds one migrated SQLite template per migration set and copies it per test database instead of re-executing every migration statement per test file.
- `apps/server/vitest.d1.config.ts` caps local `maxWorkers` (4) and uses an adequate `testTimeout` (15s) to prevent Miniflare SQLite contention flakes while still running faster than single-threaded execution.
- External verification waits (such as 5s Turnstile widget waits in `apps/www`) should be stubbed or short-circuited in unit tests rather than sleeping for real-time timeouts.